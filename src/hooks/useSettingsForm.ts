import { useEffect, useRef, useState } from "react";
import api from "../services/api";

interface UseSettingsFormOptions {
  onNameChange:  (name: string) => void;
  onPhotoChange: (url: string | null) => void;
  initialPhoto:  string | null;
}

export function useSettingsForm({ onNameChange, onPhotoChange, initialPhoto }: UseSettingsFormOptions) {
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [pwSaving, setPwSaving] = useState(false);

  // Toast state
  const [toast,    setToast]    = useState(false);
  const [toastMsg, setToastMsg] = useState("Changes saved!");
  const [toastErr, setToastErr] = useState(false);

  // Profile fields
  const [username,     setUsername]     = useState("");
  const [firstName,    setFirstName]    = useState("");
  const [lastName,     setLastName]     = useState("");
  const [displayName,  setDisplayName]  = useState("");
  const [email,        setEmail]        = useState("");
  const [phone,        setPhone]        = useState("");
  const [room,         setRoom]         = useState("");
  const [department,   setDepartment]   = useState("");
  const [grade,        setGrade]        = useState("");
  const [organization, setOrganization] = useState("");
  const [bio,          setBio]          = useState("");

  // Saved snapshot for sidebar display
  const [savedDisplayName, setSavedDisplayName] = useState("");
  const [savedDepartment,  setSavedDepartment]  = useState("");

  // Photo
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(initialPhoto);
  const fileRef = useRef<HTMLInputElement>(null);

  // Password fields
  const [currentPw, setCurrentPw] = useState("");
  const [newPw,     setNewPw]     = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  useEffect(() => {
    api.get("/users/me/").then(res => {
      const d = res.data;
      const dname = d.display_name || d.username || "";
      setUsername(d.username         || "");
      setFirstName(d.first_name      || "");
      setLastName(d.last_name        || "");
      setDisplayName(dname);
      setEmail(d.email               || "");
      setPhone(d.contact_number      || "");
      setRoom(d.room_section         || "");
      setDepartment(d.department     || "");
      setGrade(d.grade_handled       || "");
      setOrganization(d.organization || "");
      setBio(d.bio                   || "");
      setSavedDisplayName(dname);
      setSavedDepartment(d.department || "");
      onNameChange(dname || "Teacher");
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const showSuccess = (msg = "Changes saved!") => {
    setToastMsg(msg); setToastErr(false);
    setToast(true); setTimeout(() => setToast(false), 2500);
  };
  const showError = (msg: string) => {
    setToastMsg(msg); setToastErr(true);
    setToast(true); setTimeout(() => setToast(false), 3000);
  };

  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setPendingPhoto(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const saveProfile = async () => {
    setSaving(true);
    try {
      await api.patch("/users/me/", {
        username, email,
        first_name: firstName, last_name: lastName,
        display_name: displayName,
        contact_number: phone,
        room_section: room,
        department, grade_handled: grade,
        organization, bio,
      });
      const savedName = displayName.trim() || username;
      onNameChange(savedName);
      setSavedDisplayName(savedName);
      setSavedDepartment(department);
      onPhotoChange(pendingPhoto);
      showSuccess();
    } catch {
      showError("Failed to save changes.");
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    if (!currentPw || !newPw || !confirmPw) {
      showError("Please fill in all password fields."); return;
    }
    if (newPw !== confirmPw) {
      showError("New passwords do not match."); return;
    }
    if (newPw.length < 8) {
      showError("New password must be at least 8 characters."); return;
    }
    setPwSaving(true);
    try {
      await api.post("/auth/change-password/", {
        current_password: currentPw,
        new_password: newPw,
      });
      setCurrentPw(""); setNewPw(""); setConfirmPw("");
      showSuccess("Password changed successfully!");
    } catch (err: any) {
      showError(err?.response?.data?.detail || "Failed to change password.");
    } finally {
      setPwSaving(false);
    }
  };

  return {
    loading, saving, pwSaving,
    toast, toastMsg, toastErr,
    username, setUsername,
    firstName, setFirstName,
    lastName, setLastName,
    displayName, setDisplayName,
    email, setEmail,
    phone, setPhone,
    room, setRoom,
    department, setDepartment,
    grade, setGrade,
    organization, setOrganization,
    bio, setBio,
    savedDisplayName, savedDepartment,
    pendingPhoto, setPendingPhoto,
    fileRef, handlePhoto,
    currentPw, setCurrentPw,
    newPw, setNewPw,
    confirmPw, setConfirmPw,
    saveProfile, changePassword,
  };
}
