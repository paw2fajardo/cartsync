import React from 'react';
import { ShoppingCart, Store, Box, Pill, Sparkles, Apple, Carrot, Coffee } from 'lucide-react';
import { useGrocery } from '../context/GroceryContext';

const ICON_MAP: Record<string, React.FC<{ className?: string }>> = {
  'shopping-cart': ShoppingCart,
  store: Store,
  box: Box,
  pill: Pill,
  sparkles: Sparkles,
  apple: Apple,
  carrot: Carrot,
  coffee: Coffee,
};

export const ListSelector: React.FC = () => {
  const { lists, activeListId, setActiveListId, items } = useGrocery();

  const listButtonRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());

  // Auto-scroll active list pill to the center when selected or switched
  React.useEffect(() => {
    const btn = listButtonRefs.current.get(activeListId);
    if (btn) {
      btn.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [activeListId]);

  return (
    <div className="flex items-center gap-2 w-full">
        {/* Scrollable Horizontal List Pills */}
        <div className="flex-1 flex items-center gap-2 overflow-x-auto py-1 px-0.5 scrollbar-none scroll-smooth">
          {lists.map((list) => {
            const Icon = ICON_MAP[list.icon] || ShoppingCart;
            const isActive = list.id === activeListId;
            const itemCount = items.filter((i) => i.listId === list.id && !i.completed).length;

            return (
              <button
                key={list.id}
                ref={(el) => {
                  if (el) listButtonRefs.current.set(list.id, el);
                  else listButtonRefs.current.delete(list.id);
                }}
                type="button"
                onClick={() => setActiveListId(list.id)}
                className={`min-h-[44px] flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap transition-all duration-150 shrink-0 cursor-pointer active:scale-[0.97] scroll-mx-6 touch-manipulation ${
                  isActive
                    ? 'bg-emerald-700 dark:bg-emerald-700 text-white shadow-sm shadow-emerald-700/20'
                    : 'bg-white/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-900 dark:hover:text-white backdrop-blur-xs'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 stroke-[2.2] ${
                    isActive ? 'text-white' : 'text-slate-400 dark:text-slate-400'
                  }`}
                />
                <span className="tracking-tight">{list.name}</span>
                {itemCount > 0 && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {itemCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
  );
};
