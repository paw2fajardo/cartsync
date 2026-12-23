import React, { useState } from 'react';
import { ChevronDown, ChevronRight, CheckCircle2, RotateCcw, Trash2 } from 'lucide-react';
import { useGrocery } from '../context/GroceryContext';
import { GroceryItemCard } from './GroceryItemCard';

export const CompletedList: React.FC = () => {
  const { completedItems, clearCompleted, uncheckAll, activeList } = useGrocery();
  const [isOpen, setIsOpen] = useState(false);
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);

  if (completedItems.length === 0) return null;

  return (
    <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800/70 space-y-3">
      {/* Header and Actions */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="flex items-center gap-1.5 py-2 px-2.5 -ml-1 min-h-[44px] rounded-xl text-xs font-semibold tracking-tight text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer touch-manipulation"
        >
          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>Completed</span>
            <span className="text-[11px] font-normal text-slate-600 dark:text-slate-400">
              ({completedItems.length})
            </span>
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          {isConfirmingClear ? (
            <>
              <button
                type="button"
                onClick={() => {
                  clearCompleted(activeList?.id);
                  setIsConfirmingClear(false);
                }}
                aria-label={`Confirm clearing ${completedItems.length} completed items`}
                className="flex items-center gap-1 px-3 py-2 min-h-[44px] text-[11px] font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white active:scale-95 transition-all cursor-pointer touch-manipulation"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm clear?</span>
              </button>
              <button
                type="button"
                onClick={() => setIsConfirmingClear(false)}
                aria-label="Cancel clearing completed items"
                className="flex items-center gap-1 px-3 py-2 min-h-[44px] text-[11px] font-medium rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 active:scale-95 transition-all cursor-pointer touch-manipulation"
              >
                <span>Cancel</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => uncheckAll(activeList?.id)}
                className="flex items-center gap-1 px-3 py-2 min-h-[44px] text-[11px] font-medium rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 active:scale-95 transition-all cursor-pointer relative before:absolute before:-inset-1 before:content-[''] touch-manipulation"
                title="Move all completed back to active list"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Uncheck all</span>
              </button>
              <button
                type="button"
                onClick={() => setIsConfirmingClear(true)}
                className="flex items-center gap-1 px-3 py-2 min-h-[44px] text-[11px] font-medium rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all cursor-pointer relative before:absolute before:-inset-1 before:content-[''] touch-manipulation"
                title="Permanently remove completed items"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Items list */}
      {isOpen && (
        <div className="space-y-1.5 animate-in fade-in duration-150">
          {completedItems.map((item) => (
            <GroceryItemCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
};
