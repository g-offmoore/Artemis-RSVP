"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Choice = "system" | "light" | "dark";
const KEY = "artemis-theme";

// Runs before paint (inlined in <head>) so a saved choice never flashes.
export const themeBootScript = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

function apply(choice: Choice) {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

export function ThemeToggle() {
  const [choice, setChoice] = useState<Choice>("system");

  useEffect(() => {
    const saved = document.documentElement.dataset.theme;
    // Reading the DOM after mount keeps server and client markup identical.
    if (saved === "light" || saved === "dark") setChoice(saved);
  }, []);

  const options: Array<{ value: Choice; label: string; icon: React.ReactNode }> = [
    { value: "system", label: "Auto", icon: <Monitor size={14} aria-hidden /> },
    { value: "light", label: "Light", icon: <Sun size={14} aria-hidden /> },
    { value: "dark", label: "Dark", icon: <Moon size={14} aria-hidden /> },
  ];

  return (
    <div className="theme-toggle" role="group" aria-label="Color theme">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={choice === option.value}
          onClick={() => {
            setChoice(option.value);
            apply(option.value);
          }}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}
