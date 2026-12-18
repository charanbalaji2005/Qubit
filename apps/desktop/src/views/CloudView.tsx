import { ViewHeader } from "../components/icons";
import { Badge, Button, Monogram, Section } from "../components/ui";
import { newProfile } from "../lib/api";
import { useApp } from "../store/app";

// Brand colours only — no third-party logos.
const PROVIDERS: { name: string; color: string; note?: string }[] = [
  { name: "AWS", color: "#E88B00" }, { name: "Microsoft Azure", color: "#0078D4" }, { name: "Google Cloud", color: "#4285F4" },
  { name: "Oracle Cloud", color: "#C74634", note: "Always Free tier aware" }, { name: "DigitalOcean", color: "#0069E0" }, { name: "Hetzner", color: "#D50C2D" },
  { name: "Vultr", color: "#007BFC" }, { name: "Linode / Akamai", color: "#00A95C" }, { name: "OVHcloud", color: "#1D5AA8" },
  { name: "Contabo", color: "#1B9CE3" }, { name: "Hostinger", color: "#673DE6" }, { name: "Scaleway", color: "#6F28C8" },
  { name: "UpCloud", color: "#7B00FF" }, { name: "Proxmox", color: "#E57000" }, { name: "OpenStack", color: "#ED1944" },
  { name: "RunPod", color: "#673AB7", note: "GPU" }, { name: "Vast.ai", color: "#3D5368", note: "GPU" }, { name: "Lambda", color: "#5E2CA5", note: "GPU" },
];

export function CloudView() {
  const editConnection = useApp((s) => s.editConnection);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1060px] space-y-4 p-5">
        <ViewHeader icon="cloud" title="Cloud providers" subtitle="Create, resize and monitor instances through provider APIs." actions={<Badge tone="info">Planned</Badge>} />
        <div className="flex items-center gap-3 rounded-[3px] border border-border bg-panel p-3">
          <div className="flex-1">
            <div className="text-[12.5px] font-semibold">Already have a server? Connect it now.</div>
            <div className="text-[12px] text-muted">Every provider below works today over SSH — paste the IP address from your provider's console.</div>
          </div>
          <Button variant="primary" onClick={() => editConnection(newProfile())}>New SSH session…</Button>
        </div>
        <Section title="Providers">
          <div className="grid grid-cols-3 gap-x-4">
            {PROVIDERS.map((p) => (
              <div key={p.name} className="flex items-center gap-2.5 border-b border-border py-2">
                <Monogram text={p.name.replace(/[^A-Za-z]/g, "").slice(0, 2)} color={p.color} size={22} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px]">{p.name}</div>
                  <div className="text-[11px] text-muted">{p.note ? `${p.note} · ` : ""}API account planned</div>
                </div>
              </div>
            ))}
          </div>
        </Section>
        <p className="text-[11.5px] text-muted">
          When accounts arrive, Qubit will show real machine types, images and prices from each provider, label free-tier and trial resources only when the provider confirms eligibility, and always ask before creating anything billable.
        </p>
      </div>
    </div>
  );
}
