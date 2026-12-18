// In-app replacement for window.prompt (not available in every webview) and
// the keyboard-interactive (MFA / OTP) prompt requested by the SSH engine.
import { listen } from "@tauri-apps/api/event";
import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { api } from "../lib/api";
import { Button, Input, Modal } from "./ui";

interface TextPrompt {
  title: string;
  value: string;
  placeholder?: string;
  resolve: (v: string | null) => void;
}

const usePrompt = create<{ current: TextPrompt | null; set: (p: TextPrompt | null) => void }>((set) => ({
  current: null,
  set: (current) => set({ current }),
}));

export function promptText(title: string, value = "", placeholder?: string): Promise<string | null> {
  return new Promise((resolve) => usePrompt.getState().set({ title, value, placeholder, resolve }));
}

interface AuthPrompt {
  id: string;
  request: { host: string; name: string; instructions: string; prompts: [string, boolean][] };
}

export function PromptHost() {
  const current = usePrompt((s) => s.current);
  const [value, setValue] = useState("");
  const [auth, setAuth] = useState<AuthPrompt | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);

  useEffect(() => setValue(current?.value ?? ""), [current]);

  useEffect(() => {
    const un = listen<AuthPrompt>("auth://prompt", (ev) => {
      setAuth(ev.payload);
      setAnswers(ev.payload.request.prompts.map(() => ""));
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  const finish = (v: string | null) => {
    current?.resolve(v);
    usePrompt.getState().set(null);
  };
  const finishAuth = (a: string[] | null) => {
    if (auth) api.promptAnswer(auth.id, a).catch(() => {});
    setAuth(null);
  };

  return (
    <>
      {current && (
        <Modal
          open
          onOpenChange={(o) => !o && finish(null)}
          title={current.title}
          width={420}
          footer={
            <>
              <Button variant="ghost" onClick={() => finish(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => finish(value)}>OK</Button>
            </>
          }
        >
          <form onSubmit={(e) => { e.preventDefault(); finish(value); }}>
            <Input autoFocus value={value} placeholder={current.placeholder} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
          </form>
        </Modal>
      )}
      {auth && (
        <Modal
          open
          onOpenChange={(o) => !o && finishAuth(null)}
          title={<span className="flex items-center gap-2"><KeyRound size={16} /> {auth.request.name || "Additional verification"}</span>}
          description={`${auth.request.host} is asking:`}
          width={440}
          footer={
            <>
              <Button variant="ghost" onClick={() => finishAuth(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => finishAuth(answers)}>Continue</Button>
            </>
          }
        >
          {auth.request.instructions && <p className="mb-3 whitespace-pre-wrap text-[12.5px] text-mute">{auth.request.instructions}</p>}
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); finishAuth(answers); }}>
            {auth.request.prompts.map(([label, echo], i) => (
              <label key={i} className="block">
                <span className="mb-1 block text-[12px] font-medium">{label.trim()}</span>
                <Input
                  autoFocus={i === 0}
                  type={echo ? "text" : "password"}
                  value={answers[i] ?? ""}
                  onChange={(e) => setAnswers((a) => a.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </label>
            ))}
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}
    </>
  );
}
