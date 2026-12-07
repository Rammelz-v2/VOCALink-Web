import React, { useState } from "react";
import { Colors as C, FontSize } from "../styles/tokens";
import { useTheme } from "../context/ThemeContext";
import { SettingsToast } from "../components/settings/SettingsFormHelpers";
import ProfileTab    from "../components/settings/ProfileTab";
import SecurityTab   from "../components/settings/SecurityTab";
import AppearanceTab from "../components/settings/AppearanceTab";
import TabBar, { TabItem } from "../components/ui/TabBar";
import { useSettingsForm } from "../hooks/useSettingsForm";

type Tab = "profile" | "security" | "appearance";

const TABS: TabItem[] = [
  { id: "profile",    label: "Profile"    },
  { id: "security",   label: "Security"   },
  { id: "appearance", label: "Appearance" },
];

interface SettingsProps {
  teacherName:   string;
  teacherPhoto:  string | null;
  onNameChange:  (name: string) => void;
  onPhotoChange: (url: string | null) => void;
}

const Settings: React.FC<SettingsProps> = ({ teacherPhoto, onNameChange, onPhotoChange }) => {
  const { isDark, toggle: toggleTheme } = useTheme();
  const [tab, setTab] = useState<Tab>("profile");

  const form = useSettingsForm({ onNameChange, onPhotoChange, initialPhoto: teacherPhoto });

  if (form.loading) return (
    <div style={{ padding: 20, color: C.text3, fontSize: FontSize.sm }}>Loading profile...</div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

      <TabBar tabs={TABS} active={tab} onSelect={(id) => setTab(id as Tab)} />

      {tab === "profile" && (
        <ProfileTab
          pendingPhoto={form.pendingPhoto}  setPendingPhoto={form.setPendingPhoto}
          fileRef={form.fileRef}            onFileChange={form.handlePhoto}
          username={form.username}          savedDisplayName={form.savedDisplayName}
          savedDepartment={form.savedDepartment}
          firstName={form.firstName}        setFirstName={form.setFirstName}
          lastName={form.lastName}          setLastName={form.setLastName}
          displayName={form.displayName}    setDisplayName={form.setDisplayName}
          email={form.email}                setEmail={form.setEmail}
          phone={form.phone}                setPhone={form.setPhone}
          room={form.room}                  setRoom={form.setRoom}
          department={form.department}      setDepartment={form.setDepartment}
          grade={form.grade}                setGrade={form.setGrade}
          organization={form.organization}  setOrganization={form.setOrganization}
          bio={form.bio}                    setBio={form.setBio}
          saving={form.saving}              onSave={form.saveProfile}
        />
      )}

      {tab === "security" && (
        <SecurityTab
          currentPw={form.currentPw} setCurrentPw={form.setCurrentPw}
          newPw={form.newPw}         setNewPw={form.setNewPw}
          confirmPw={form.confirmPw} setConfirmPw={form.setConfirmPw}
          pwSaving={form.pwSaving}   onChangePassword={form.changePassword}
        />
      )}

      {tab === "appearance" && (
        <AppearanceTab isDark={isDark} toggleTheme={toggleTheme} />
      )}

      <SettingsToast visible={form.toast} message={form.toastMsg} isError={form.toastErr} />
    </div>
  );
};

export default Settings;
