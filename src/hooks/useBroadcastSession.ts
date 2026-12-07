import { useEffect, useRef, useState } from "react";
import api from "../services/api";
import { useSession } from "../context/SessionContext";
import type { SessionParticipant } from "../types";

export type { SessionParticipant };
export type { StudentActivity } from "../types";

const SpeechRecognition: any =
  (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

// ── Noise-robustness tuning (adjust these by testing in a real noisy room) ──
// Ignore final results whose confidence is below this. 0 = browser didn't report → pass through.
const CONFIDENCE_THRESHOLD = 0.6;
// Drop results with fewer words than this (single-word hits are usually noise).
const MIN_WORDS = 2;
// Speech-level gate: a result is only accepted if the mic level (0–1) was at least
// this high within the last ~1.5 s. Raise it to reject far-away chatter, lower it
// if quiet speakers get cut off. Only applied when the level meter is running.
const MIN_LEVEL = 0.08;
// Level above which we consider "someone is speaking" (used by the watchdog).
const SPEECH_LEVEL = 0.15;
// If speech is detected for this long with no recognition result, restart recognition.
const WATCHDOG_MS = 8000;
// Restart delays (ms)
const RESTART_DELAY_NORMAL = 50;
const RESTART_DELAY_MAX = 3000;
// Client-side endpointing: in noisy rooms Chrome may never mark a result "final".
// If the interim text hasn't changed for STABLE_MS, treat the sentence as finished and send it.
const STABLE_MS = 1200;
// Hard cap: if one utterance stays unfinalised this long (constant interim updates
// from noise or non-stop talking), send what we have so nothing is held back.
const MAX_HOLD_MS = 7000;

// Max number of failed broadcasts to queue for retry.
const MAX_RETRY_QUEUE = 8;

export interface CommRequest {
  id:           string;
  student_id:   number;
  student_name: string;
  request_type: string;
  status:       string;
  note:         string | null;
  created_at:   string;
}

export function useBroadcastSession() {
  const {
    sessionLoading,
    sessionActive,    setSessionActive,
    sessionCode,      setSessionCode,
    togglingSession,  setTogglingSession,
    studentActivity,  activityLoading,
    sentLines,        setSentLines,
    participants,
    joinToasts,       leaveToasts,
    dismissJoinToast, dismissLeaveToast,
  } = useSession();

  const [activeRequests,        setActiveRequests]        = useState<CommRequest[]>([]);
  const [recording,             setRecording]             = useState(false);
  const [lastText,              setLastText]              = useState("");
  const [error,                 setError]                 = useState("");
  const [manualText,            setManualText]            = useState("");
  const [panelOpen,             setPanelOpen]             = useState(false);
  const [requestsPanelOpen,     setRequestsPanelOpen]     = useState(false);
  const [hintDismissed,         setHintDismissed]         = useState(false);
  const [isFullscreen,          setIsFullscreen]          = useState(false);
  const [showEmergencyAlert,    setShowEmergencyAlert]    = useState(false);
  const [participantsPanelOpen, setParticipantsPanelOpen] = useState(false);

  // ── mic level ─────────────────────────────────────────────────────────────
  const [micLevel, setMicLevel]  = useState(0); // 0–1 volume

  const retryQueueRef       = useRef<string[]>([]);
  const retryingRef         = useRef(false);
  const audioCtxRef         = useRef<AudioContext | null>(null);
  const analyserRef         = useRef<AnalyserNode | null>(null);
  const streamRef           = useRef<MediaStream | null>(null);
  const micLevelIntervalRef = useRef<number>(0);

  // ── Noise-handling refs ───────────────────────────────────────────────────
  const levelMeterOkRef   = useRef(false);   // true only if the level meter is actually running
  const recentLevelRef    = useRef(0);       // decaying peak of mic level (~1.5 s memory)
  const speechStartRef    = useRef(0);       // when continuous speech-level audio began (0 = none)
  const lastLoudAtRef     = useRef(0);       // last time level was above SPEECH_LEVEL
  const lastResultAtRef   = useRef(0);       // last time recognition produced ANY result
  const errorStreakRef    = useRef(0);       // consecutive recognition errors (for backoff)
  const pendingInterimRef = useRef("");      // interim text not yet finalised (flushed on end)
  const restartTimerRef   = useRef<number>(0);
  const stableTimerRef    = useRef<number>(0);   // fires when interim text stops changing
  const utteranceStartRef = useRef(0);           // when the current unfinalised utterance began
  const sendChainRef      = useRef<Promise<void>>(Promise.resolve()); // keeps broadcasts in order

  // ── Retry queue: re-send failed broadcasts every 5 s ─────────────────────
  useEffect(() => {
    if (!sessionActive) { retryQueueRef.current = []; return; }
    const iv = setInterval(async () => {
      if (!retryQueueRef.current.length || retryingRef.current) return;
      retryingRef.current = true;
      const text = retryQueueRef.current[0];
      try {
        await api.post("/broadcast/", { text, speaker: "teacher" });
        retryQueueRef.current.shift();
        setSentLines(prev => [...prev.slice(-29), text]);
        if (!retryQueueRef.current.length) setError("");
      } catch {}
      retryingRef.current = false;
    }, 5000);
    return () => clearInterval(iv);
  }, [sessionActive]);

  const seenEmergencyIdsRef = useRef<Set<string>>(new Set());
  const activityRef         = useRef<HTMLDivElement>(null);
  const chatRef             = useRef<HTMLDivElement>(null);
  const containerRef        = useRef<HTMLDivElement>(null);
  const stickRef            = useRef(true);
  const isRecordingRef      = useRef(false);
  const recognitionRef      = useRef<any>(null);

  const sessionActiveRef = useRef(sessionActive);
  useEffect(() => {
    sessionActiveRef.current = sessionActive;
    if (!sessionActive && isRecordingRef.current) stopRecording();
    if (!sessionActive) stickRef.current = true;
  }, [sessionActive]);

  // ── Request polling ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!sessionActive) { setActiveRequests([]); return; }
    const poll = () => {
      api.get("/requests/active/?since=0")
        .then(res => {
          const requests: CommRequest[] = res.data;
          setActiveRequests(requests);
          const newEmergencies = requests.filter(
            r => r.request_type === "emergency" &&
                 r.status === "pending" &&
                 !seenEmergencyIdsRef.current.has(r.id)
          );
          if (newEmergencies.length > 0) {
            newEmergencies.forEach(r => seenEmergencyIdsRef.current.add(r.id));
            setShowEmergencyAlert(true);
          }
        }).catch(() => {});
    };
    poll();
    const iv = setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, [sessionActive]);

  const onFeedScroll = () => {
    const el = activityRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useEffect(() => {
    const el = activityRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [studentActivity.length]);
  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [sentLines.length, panelOpen]);

  // ── Fullscreen ────────────────────────────────────────────────────────────
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {
        setError("Fullscreen isn't supported in this browser.");
      });
    } else {
      document.exitFullscreen?.();
    }
  };

  // ── Mic level teardown helper ─────────────────────────────────────────────
  const stopMicLevel = () => {
    window.clearInterval(micLevelIntervalRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current  = null;
    analyserRef.current  = null;
    streamRef.current    = null;
    levelMeterOkRef.current = false;
    recentLevelRef.current  = 0;
    speechStartRef.current  = 0;
    setMicLevel(0);
  };

  // ── Broadcast one transcript line (ordered, with retry queue on failure) ──
  const sendTranscript = (text: string) => {
    sendChainRef.current = sendChainRef.current.then(async () => {
      if (!sessionActiveRef.current) return;
      try {
        await api.post("/broadcast/", { text, speaker: "teacher" });
        setLastText(text);
        setSentLines(prev => [...prev.slice(-29), text]);
        if (!retryQueueRef.current.length) setError("");
      } catch {
        if (retryQueueRef.current.length < MAX_RETRY_QUEUE) {
          retryQueueRef.current.push(text);
          setError("Connection blip — retrying transcript…");
        }
      }
    });
  };

  // ── Noise filter: is this text worth broadcasting? ────────────────────────
  const passesNoiseFilter = (text: string) => {
    if (!text) return false;
    if (text.split(/\s+/).length < MIN_WORDS) return false;
    // Only gate on volume if the meter is actually running (otherwise we'd block everything).
    if (levelMeterOkRef.current && recentLevelRef.current < MIN_LEVEL) return false;
    return true;
  };

  // ── Endpointing: send interim text that Chrome never finalised ────────────
  const clearUtteranceTimers = () => {
    window.clearTimeout(stableTimerRef.current);
    utteranceStartRef.current = 0;
  };

  const flushInterim = () => {
    clearUtteranceTimers();
    const text = pendingInterimRef.current.trim();
    pendingInterimRef.current = "";
    if (!text || !isRecordingRef.current || !sessionActiveRef.current) return;
    // abort() discards the stalled utterance so a late "final" can't be sent twice;
    // onend then restarts recognition for the next sentence.
    recognitionRef.current?.abort();
    if (passesNoiseFilter(text)) sendTranscript(text);
  };

  // Called on every interim update: (re)start the "text stopped changing" timer.
  const armEndpointing = () => {
    const now = Date.now();
    if (!utteranceStartRef.current) utteranceStartRef.current = now;
    window.clearTimeout(stableTimerRef.current);
    if (now - utteranceStartRef.current >= MAX_HOLD_MS) { flushInterim(); return; }
    stableTimerRef.current = window.setTimeout(flushInterim, STABLE_MS);
  };

  // ── Speech recognition ────────────────────────────────────────────────────
  const stopRecording = () => {
    isRecordingRef.current = false;
    clearUtteranceTimers();
    window.clearTimeout(restartTimerRef.current);
    recognitionRef.current?.abort();
    recognitionRef.current = null;
    pendingInterimRef.current = "";
    errorStreakRef.current = 0;
    setRecording(false);
    setLastText("");
    stopMicLevel();
    retryQueueRef.current = []; // abandon queued retries when mic stops
  };
  useEffect(() => () => stopRecording(), []);

  const startRecording = async () => {
    if (isRecordingRef.current) return;
    if (!sessionActiveRef.current) { setError("Start a session first."); return; }
    if (!SpeechRecognition)        { setError("Speech recognition requires Chrome or Edge."); return; }

    setError(""); setLastText("");
    isRecordingRef.current = true;
    setRecording(true);
    errorStreakRef.current  = 0;
    lastResultAtRef.current = Date.now();
    speechStartRef.current  = 0;
    lastLoudAtRef.current   = 0;
    pendingInterimRef.current = "";

    // Mic level meter + watchdog — best-effort; never blocks STT if getUserMedia fails
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl:  true,
          channelCount:     1,
        },
        video: false,
      });

      // If the user stopped recording while we were waiting for permission,
      // release the stream immediately so the mic indicator doesn't stay on.
      if (!isRecordingRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      const ctx      = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioCtxRef.current  = ctx;
      analyserRef.current  = analyser;
      streamRef.current    = stream;
      levelMeterOkRef.current = true;

      const data = new Uint8Array(analyser.frequencyBinCount);
      micLevelIntervalRef.current = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        const avg   = data.reduce((s, v) => s + v, 0) / data.length;
        const level = Math.min(1, avg / 48);
        setMicLevel(level);

        // Decaying peak (~1.5 s memory) used by the speech-level gate
        recentLevelRef.current = Math.max(recentLevelRef.current * 0.9, level);

        const now = Date.now();

        // Track continuous "someone is speaking" periods
        if (level > SPEECH_LEVEL) {
          lastLoudAtRef.current = now;
          if (!speechStartRef.current) speechStartRef.current = now;
        } else if (speechStartRef.current && now - lastLoudAtRef.current > 2000) {
          speechStartRef.current = 0; // went quiet for 2 s → reset
        }

        // Watchdog: loud audio for WATCHDOG_MS but recognition produced nothing → restart it
        if (
          isRecordingRef.current &&
          speechStartRef.current &&
          now - Math.max(speechStartRef.current, lastResultAtRef.current) > WATCHDOG_MS
        ) {
          lastResultAtRef.current = now;     // avoid re-triggering every tick
          speechStartRef.current  = now;
          setError("Mic isn't picking up clearly — restarting. Try moving closer or use quick messages.");
          recognitionRef.current?.abort();   // onend will restart it cleanly
        }
      }, 100);
    } catch {
      levelMeterOkRef.current = false; // no meter → no volume gate, no watchdog
    }

    // The user may have hit stop during the permission prompt
    if (!isRecordingRef.current) return;

    const createAndStart = () => {
      if (!isRecordingRef.current) return;

      const recog = new SpeechRecognition();
      recog.continuous     = true;
      recog.interimResults = true;

      recog.onresult = (e: any) => {
        lastResultAtRef.current = Date.now();
        errorStreakRef.current  = 0;

        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) {
            pendingInterimRef.current = "";
            clearUtteranceTimers();
            const conf = r[0].confidence;
            // Filter low-confidence results (conf === 0 means browser didn't report → pass through)
            if (conf > 0 && conf < CONFIDENCE_THRESHOLD) continue;
            const text = r[0].transcript.trim();
            if (!sessionActiveRef.current) continue;
            if (!passesNoiseFilter(text)) continue;
            sendTranscript(text);
          } else {
            interim += r[0].transcript;
          }
        }
        if (interim) {
          pendingInterimRef.current = interim;
          setLastText(interim);
          armEndpointing();
        }
      };

      recog.onerror = (e: any) => {
        if (e.error === "no-speech" || e.error === "aborted") return;

        // Permission problems won't fix themselves — stop looping and tell the user.
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          setError("Microphone permission is blocked. Allow mic access in the browser and try again.");
          stopRecording();
          return;
        }

        // network / audio-capture / etc: let onend retry with backoff
        errorStreakRef.current += 1;
        setError(`Mic error: ${e.error}`);
      };

      recog.onend = () => {
        // Don't lose words that were still interim when the session ended
        clearUtteranceTimers();
        const leftover = pendingInterimRef.current.trim();
        pendingInterimRef.current = "";
        if (leftover && sessionActiveRef.current && passesNoiseFilter(leftover)) {
          sendTranscript(leftover);
        }

        if (!isRecordingRef.current) return;

        // Fast restart normally; exponential backoff after repeated errors
        const streak = errorStreakRef.current;
        const delay  = streak > 0
          ? Math.min(RESTART_DELAY_MAX, 250 * 2 ** (streak - 1))
          : RESTART_DELAY_NORMAL;
        restartTimerRef.current = window.setTimeout(createAndStart, delay);
      };

      recognitionRef.current = recog;
      try {
        recog.start();
      } catch {
        // start() throws if called while a previous instance is still stopping
        errorStreakRef.current += 1;
        restartTimerRef.current = window.setTimeout(createAndStart, 300);
      }
    };

    createAndStart();
  };

  // ── Session toggle ────────────────────────────────────────────────────────
  const toggleSession = async () => {
    setTogglingSession(true);
    try {
      const res      = await api.post("/sessions/toggle");
      const nowActive = res.data.active as boolean;
      setSessionActive(nowActive);
      sessionActiveRef.current = nowActive;
      setSessionCode(res.data.session_code || null);
      if (nowActive) {
        setHintDismissed(false);
        startRecording();
      } else {
        if (isRecordingRef.current) stopRecording();
      }
    } catch {}
    setTogglingSession(false);
  };

  // ── Request actions ───────────────────────────────────────────────────────
  const acknowledgeRequest = async (id: string) => {
    try {
      const req = activeRequests.find(r => r.id === id);
      await api.patch(`/requests/${id}/`, { status: "acknowledged" });
      setActiveRequests(prev => prev.map(r => r.id === id ? { ...r, status: "acknowledged" } : r));
      if (req) {
        // Broadcast so the student's app can show immediate feedback.
        await api.post("/broadcast/", {
          text: `​[ACK] ${req.student_name}: your request has been seen.`,
          speaker: "teacher",
        });
      }
    } catch { setError("Couldn't update the request."); }
  };
  const resolveRequest = async (id: string) => {
    try {
      await api.patch(`/requests/${id}/`, { status: "resolved" });
      setActiveRequests(prev => prev.filter(r => r.id !== id));
    } catch { setError("Couldn't update the request."); }
  };
  const handleManualSend = async () => {
    const text = manualText.trim();
    if (!text) return;
    setManualText("");
    try {
      await api.post("/broadcast/", { text, speaker: "teacher" });
      setSentLines(prev => [...prev.slice(-29), text]);
    } catch {
      setError("Broadcast failed — is the session still active?");
    }
  };
  const handleQuickSend = async (text: string) => {
    try {
      await api.post("/broadcast/", { text, speaker: "teacher" });
      setSentLines(prev => [...prev.slice(-29), text]);
    } catch {
      setError("Broadcast failed — is the session still active?");
    }
  };

  const micOff   = sessionActive && !recording;
  const showHint = micOff && !hintDismissed;

  return {
    sessionLoading,
    recording, lastText, error, setError,
    sessionActive, sessionCode, togglingSession,
    sentLines, studentActivity, activityLoading, manualText, setManualText,
    panelOpen, setPanelOpen, hintDismissed, setHintDismissed, isFullscreen,
    requestsPanelOpen, setRequestsPanelOpen,
    activeRequests, acknowledgeRequest, resolveRequest,
    showEmergencyAlert, setShowEmergencyAlert,
    participants, joinToasts, dismissJoinToast, leaveToasts, dismissLeaveToast,
    participantsPanelOpen, setParticipantsPanelOpen,
    micOff, showHint,
    micLevel,
    activityRef, chatRef, containerRef,
    onFeedScroll, toggleFullscreen, toggleSession, handleManualSend, handleQuickSend,
    startRecording, stopRecording,
  };
}