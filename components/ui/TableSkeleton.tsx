import React from 'react';

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
}

export function TableSkeleton({ rows = 5, columns = 5 }: TableSkeletonProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
        <div className="flex gap-4">
          {Array.from({ length: columns }).map((_, idx) => (
            <div
              key={idx}
              className="h-3.5 flex-1 animate-pulse rounded-md bg-slate-200"
            />
          ))}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, rowIdx) => (
          <div key={rowIdx} className="flex items-center gap-4 px-4 py-4">
            {Array.from({ length: columns }).map((__, colIdx) => (
              <div
                key={colIdx}
                className="h-4 flex-1 animate-pulse rounded-md bg-slate-100"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
