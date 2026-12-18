import { Cloud, Server } from "lucide-react";
import { IconTile, ViewHeader } from "../components/icons";
import { Badge, Button } from "../components/ui";
import { newProfile } from "../lib/api";
import { useApp } from "../store/app";

// Brand colours only — no third-party logos.
const PROVIDERS: { name: string; color: string; note?: string }[] = [
  { name: "AWS", color: "#FF9900" }, { name: "Microsoft Azure", color: "#0078D4" }, { name: "Google Cloud", color: "#4285F4" },
  { name: "Oracle Cloud", color: "#C74634", note: "Always Free tier aware" }, { name: "DigitalOcean", color: "#0080FF" }, { name: "Hetzner", color: "#D50C2D" },
  { name: "Vultr", color: "#007BFC" }, { name: "Linode / Akamai", color: "#00A95C" }, { name: "OVHcloud", color: "#123F6D" },
  { name: "Contabo", color: "#1B9CE3" }, { name: "Hostinger", color: "#673DE6" }, { name: "Scaleway", color: "#4F0599" },
  { name: "UpCloud", color: "#7B00FF" }, { name: "Proxmox", color: "#E57000" }, { name: "OpenStack", color: "#ED1944" },
  { name: "RunPod", color: "#673AB7", note: "GPU" }, { name: "Vast.ai", color: "#2C3E50", note: "GPU" }, { name: "Lambda", color: "#5E2CA5", note: "GPU" },
];

export function CloudView() {
  const editConnection = useApp((s) => s.editConnection);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1060px] p-7">
        <ViewHeader icon="cloud" title="Cloud Providers" subtitle="Create, resize and monitor instances through provider APIs." actions={<Badge tone="info">Milestone 2</Badge>} />
        <div className="glass mb-4 flex items-center gap-4 rounded-3xl p-5">
          <IconTile icon={Server} tone="emerald" size={44} />
          <div className="flex-1">
            <div className="text-[15px] font-semibold">Already have a server? Connect it now.</div>
            <div className="text-[12.5px] text-mute">Every provider below works today over SSH — paste the IP address from your provider's console.</div>
          </div>
          <Button variant="primary" onClick={() => editConnection(newProfile())}>Add server</Button>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {PROVIDERS.map((p, i) => (
            <div key={p.name} style={{ animationDelay: `${i * 25}ms` }} className="q-hover q-fade-up glass flex items-center gap-3 rounded-2xl p-4">
              <span className="q-tile q-anim-wiggle flex h-10 w-10 items-center justify-center rounded-xl text-white" style={{ background: `linear-gradient(145deg, ${p.color}dd, ${p.color})`, boxShadow: `0 4px 10px -4px ${p.color}` }}>
                <Cloud size={20} className="q-glyph" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-semibold">{p.name}</div>
                <div className="text-[11.5px] text-mute">{p.note ? `${p.note} · ` : ""}API account — planned</div>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[12px] text-mute">
          When accounts arrive, Qubit will show real machine types, images and prices from each provider, label free-tier and trial resources only when the provider confirms eligibility, and always ask before creating anything billable.
        </p>
      </div>
    </div>
  );
}
