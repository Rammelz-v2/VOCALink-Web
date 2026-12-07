import React from "react";
import { Colors as C, FontSize, Radius } from "../../styles/tokens";

export interface TabItem {
  id:    string;
  label: string;
}

interface TabBarProps {
  tabs:     TabItem[];
  active:   string;
  onSelect: (id: string) => void;
}

const TabBar: React.FC<TabBarProps> = ({ tabs, active, onSelect }) => (
  <div style={{
    display: "flex", gap: 2,
    background: C.gray,
    borderRadius: Radius.md,
    padding: 3,
    width: "fit-content",
  }}>
    {tabs.map(t => (
      <button
        key={t.id}
        onClick={() => onSelect(t.id)}
        style={{
          fontSize: FontSize.sm,
          padding: "6px 18px",
          borderRadius: (Radius as any).sm ?? 6,
          border: "none",
          cursor: "pointer",
          fontFamily: "inherit",
          fontWeight: active === t.id ? 500 : 400,
          background: active === t.id ? C.white : "transparent",
          color: active === t.id ? C.text : C.text3,
          boxShadow: active === t.id ? "0 0 0 0.5px #DDD" : "none",
          transition: "all 0.15s",
        }}
      >
        {t.label}
      </button>
    ))}
  </div>
);

export default TabBar;
