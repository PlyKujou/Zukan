import { PalettePicker } from "@/components/PalettePicker";
import { ModePicker } from "@/components/ModePicker";
import { SettingsNav } from "@/components/SettingsNav";

export const metadata = { title: "Appearance · Zukan" };

export default function AppearanceSettingsPage() {
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
      <div>
        <p className="eyebrow mb-1">Settings</p>
        <h1 className="text-2xl font-bold">Appearance</h1>
      </div>
      <SettingsNav active="appearance" />
      <section className="card p-5 space-y-3">
        <div>
          <h2 className="font-semibold">Mode</h2>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Light, dark, or match your device&apos;s setting.
          </p>
        </div>
        <ModePicker />
      </section>
      <section className="card p-5 space-y-3">
        <div>
          <h2 className="font-semibold">Color scheme</h2>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Changes buttons, highlights and links across Zukan. Signed in, it follows you to every device.
          </p>
        </div>
        <PalettePicker />
      </section>
    </div>
  );
}
