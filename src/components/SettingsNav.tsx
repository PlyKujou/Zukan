import Link from "next/link";

const PAGES = [
  { id: "appearance", href: "/settings/appearance", label: "Appearance" },
  { id: "privacy", href: "/settings/privacy", label: "Feed, privacy & safety" },
] as const;

export function SettingsNav({ active }: { active: (typeof PAGES)[number]["id"] }) {
  return (
    <nav className="flex gap-1 p-1 rounded-xl w-fit" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label="Settings pages">
      {PAGES.map((p) => {
        const on = p.id === active;
        return (
          <Link
            key={p.id}
            href={p.href}
            aria-current={on ? "page" : undefined}
            className="px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors"
            style={{ backgroundColor: on ? "var(--accent)" : "transparent", color: on ? "var(--on-accent)" : "var(--text-muted)" }}
          >
            {p.label}
          </Link>
        );
      })}
    </nav>
  );
}
