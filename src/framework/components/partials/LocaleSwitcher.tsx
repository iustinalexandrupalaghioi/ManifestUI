"use client";

import { useLocale } from "next-intl";
import { useTransition } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Languages } from "lucide-react";

// Locale display names are hardcoded (not routed through the message
// catalog) since each one is only ever shown in its own language — e.g.
// "Română" doesn't need an English translation, it *is* the label.
const LOCALE_NAMES: Record<string, string> = {
  en: "English",
  ro: "Română",
};

function useLocaleSwitch() {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const setLocale = (nextLocale: string) => {
    startTransition(() => {
      router.replace(pathname, { locale: nextLocale });
    });
  };

  return { locale, isPending, setLocale };
}

function LocaleRadioItems({
  locale,
  setLocale,
}: {
  locale: string;
  setLocale: (locale: string) => void;
}) {
  return (
    <DropdownMenuRadioGroup value={locale} onValueChange={setLocale}>
      {routing.locales.map((code) => (
        <DropdownMenuRadioItem key={code} value={code}>
          {LOCALE_NAMES[code] ?? code}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/**
 * The toolbar language switch (CMS and Studio navbars, the CMS ☰ menu): with up
 * to three languages a visible EN / RO segmented control, the current one marked;
 * with more, an icon button that opens the list.
 */
export function LocaleSwitcher({
  size = "sm",
  label,
  className,
}: {
  size?: "sm" | "icon-sm" | "icon";
  /** Accessible name of the switch. */
  label?: string;
  className?: string;
} = {}) {
  const { locale, isPending, setLocale } = useLocaleSwitch();

  if (routing.locales.length <= 1) return null;

  if (routing.locales.length <= 3)
    return (
      <div role="group" aria-label={label} className={cn("flex items-center rounded-md border p-0.5", className)}>
        {routing.locales.map((code) => {
          const current = code === locale;
          return (
            <button
              key={code}
              type="button"
              lang={code}
              aria-label={LOCALE_NAMES[code] ?? code}
              aria-pressed={current}
              disabled={isPending}
              onClick={() => !current && setLocale(code)}
              className={cn(
                "flex h-7 min-w-8 items-center justify-center rounded-[5px] px-1.5 text-xs font-semibold uppercase outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                current ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {code}
            </button>
          );
        })}
      </div>
    );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={size}
          disabled={isPending}
          aria-label={label}
          title={label}
          className={className}
        >
          <Languages size={16} className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-content" align="start">
        <LocaleRadioItems locale={locale} setLocale={setLocale} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Nested submenu, for embedding inside another dropdown menu (currently
// unused: the navbars show the standalone trigger).
export function LocaleMenuSub({ label }: { label: string }) {
  const { locale, setLocale } = useLocaleSwitch();

  if (routing.locales.length <= 1) return null;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Languages size={16} className="text-muted-foreground" />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <LocaleRadioItems locale={locale} setLocale={setLocale} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
