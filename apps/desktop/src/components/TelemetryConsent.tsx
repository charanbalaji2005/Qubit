// First-run question for the opt-in usage statistics, and the Settings switch.
import { BarChart3 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type TelemetryStatus } from "../lib/api";
import { useApp } from "../store/app";
import { Button, Check, Modal } from "./ui";

/** What is sent, shown in the prompt and in Settings. */
export function TelemetryDetails() {
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-fg-2">
      <li>a random install id (not linked to your name or computer)</li>
      <li>Qubit version, operating system and version, CPU type</li>
      <li>your public IP address</li>
      <li>how many sessions of each kind you open (local, SSH, WSL, tunnels…)</li>
    </ul>
  );
}

export function TelemetryConsent() {
  const [status, setStatus] = useState<TelemetryStatus | null>(null);
  useEffect(() => {
    api.telemetryStatus().then(setStatus).catch(() => {});
  }, []);
  if (!status?.available || status.consent !== null) return null;
  const answer = (allow: boolean) => {
    api.setTelemetryConsent(allow).then(setStatus).catch(() => setStatus(null));
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && answer(false)}
      title="Help improve Qubit"
      icon={<BarChart3 size={14} className="text-info" />}
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={() => answer(false)}>Don't allow</Button>
          <Button variant="primary" onClick={() => answer(true)}>Allow</Button>
        </>
      }
    >
      <p className="mb-2 text-[12.5px]">May Qubit send anonymous usage statistics? They show which systems and features to support. If you allow it, Qubit sends:</p>
      <TelemetryDetails />
      <p className="mt-2 text-[12px] text-muted">
        Server names, user names, passwords, commands and files are never sent. You can change this at any time in Settings.
      </p>
    </Modal>
  );
}

/** Settings row: on/off switch (a note when this build has no statistics endpoint). */
export function TelemetrySetting() {
  const [status, setStatus] = useState<TelemetryStatus | null>(null);
  useEffect(() => {
    api.telemetryStatus().then(setStatus).catch(() => {});
  }, []);
  if (!status) return null;
  if (!status.available) return <p className="text-[12px] text-muted">This build does not collect usage statistics.</p>;
  return (
    <div className="space-y-1.5">
      <Check
        checked={status.consent === true}
        onChange={(v) =>
          api
            .setTelemetryConsent(v)
            .then(setStatus)
            .catch((e) => useApp.getState().toast("error", String(e?.message ?? e)))
        }
        label="Send anonymous usage statistics"
      />
      <div className="pl-6">
        <TelemetryDetails />
      </div>
    </div>
  );
}
