import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './ui/primitives.tsx';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface PaginationBarProps {
  pagination?: PaginationMeta | null;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
}

export function PaginationBar({ pagination, onPageChange, itemLabel = 'records' }: PaginationBarProps) {
  if (!pagination || pagination.total <= 0) return null;

  const { page, limit, total, totalPages } = pagination;
  const start = (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-t border-white/10 bg-white/[0.02] text-xs">
      <div className="text-slate-400 font-mono-tabular">
        Showing <span className="text-slate-200 font-semibold">{start}–{end}</span> of{' '}
        <span className="text-slate-200 font-semibold">{total}</span> {itemLabel} · Page{' '}
        <span className="text-slate-200 font-semibold">{page}</span> of{' '}
        <span className="text-slate-200 font-semibold">{totalPages}</span>
      </div>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}
