import { ArrowLeft, Check, Moon, Sun } from 'lucide-react';
import { ACCENTS, TextSize, setAppearance, setTheme, useAppearance, useTheme } from '../lib/prefs';

/** Pick a colour, light or dark, and text size. Saved on this device. */
export function AppearanceView({ onBack }: { onBack: () => void }) {
  const look = useAppearance();
  const [theme] = useTheme();
  const option = (active: boolean) =>
    `flex-1 flex items-center justify-center gap-2 rounded-2xl border py-3 text-sm font-medium cursor-pointer transition ${
      active ? 'border-accent text-accent bg-accent/5' : 'border-zinc-200 dark:border-zinc-700 hover:border-accent/50'
    }`;
  const sizes: { id: TextSize; label: string }[] = [
    { id: 'small', label: 'Small' },
    { id: 'normal', label: 'Normal' },
    { id: 'large', label: 'Large' },
  ];
  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-zinc-900">
      <header className="h-16 shrink-0 flex items-center gap-3 px-3 sm:px-4 bg-panel border-b border-black/5 dark:border-white/5">
        <button onClick={onBack} className="p-2 -ml-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <h2 className="font-medium">Appearance</h2>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-6 space-y-8 max-w-lg w-full mx-auto">
        <section>
          <h3 className="text-sm font-semibold text-zinc-500 mb-3">Colour</h3>
          <div className="grid grid-cols-4 gap-3">
            {ACCENTS.map((a) => {
              const active = look.accent.toLowerCase() === a.value;
              return (
                <button
                  key={a.value}
                  onClick={() => setAppearance({ accent: a.value })}
                  className="flex flex-col items-center gap-1.5 cursor-pointer"
                  aria-label={`${a.name} colour`}
                  aria-pressed={active}
                >
                  <span
                    className={`w-11 h-11 rounded-full flex items-center justify-center text-white ring-offset-2 ring-offset-white dark:ring-offset-zinc-900 ${active ? 'ring-2 ring-zinc-900 dark:ring-white' : ''}`}
                    style={{ background: a.value }}
                  >
                    {active && <Check size={18} />}
                  </span>
                  <span className="text-xs text-zinc-500">{a.name}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold text-zinc-500 mb-3">Theme</h3>
          <div className="flex gap-3">
            <button className={option(theme === 'light')} onClick={() => setTheme('light')}>
              <Sun size={16} /> Light
            </button>
            <button className={option(theme === 'dark')} onClick={() => setTheme('dark')}>
              <Moon size={16} /> Dark
            </button>
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold text-zinc-500 mb-3">Text size</h3>
          <div className="flex gap-3">
            {sizes.map((s) => (
              <button key={s.id} className={option(look.textSize === s.id)} onClick={() => setAppearance({ textSize: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold text-zinc-500 mb-3">Preview</h3>
          <div className="chat-wallpaper rounded-2xl p-4 space-y-2">
            <div className="max-w-[75%] rounded-2xl rounded-tl-sm bg-white dark:bg-zinc-800 px-3 py-2 text-sm shadow-sm">Hey! Are you going to the event on Saturday?</div>
            <div className="max-w-[75%] ml-auto rounded-2xl rounded-tr-sm bg-bubble-out px-3 py-2 text-sm shadow-sm">Yes, see you there 🎉</div>
          </div>
        </section>
        <p className="text-xs text-zinc-400 text-center">Saved on this device.</p>
      </div>
    </div>
  );
}
