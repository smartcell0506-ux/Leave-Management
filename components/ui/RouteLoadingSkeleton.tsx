import React from 'react';

export function RouteLoadingSkeleton() {
  return (
    <div className="mx-auto max-w-6xl animate-pulse space-y-4 pb-8">
      {/* Header skeleton */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-slate-200" />
          <div className="space-y-2">
            <div className="h-5 w-40 rounded-lg bg-slate-200" />
            <div className="h-3 w-28 rounded-md bg-slate-200/80" />
          </div>
        </div>
        <div className="h-8 w-20 rounded-xl bg-slate-200" />
      </div>

      {/* Filter / summary bar skeleton */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="h-20 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="h-3 w-16 rounded bg-slate-200" />
          <div className="mt-3 h-6 w-12 rounded bg-slate-200" />
        </div>
        <div className="h-20 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="h-3 w-16 rounded bg-slate-200" />
          <div className="mt-3 h-6 w-12 rounded bg-slate-200" />
        </div>
        <div className="hidden h-20 rounded-2xl border border-slate-200 bg-white p-4 sm:block">
          <div className="h-3 w-16 rounded bg-slate-200" />
          <div className="mt-3 h-6 w-12 rounded bg-slate-200" />
        </div>
        <div className="hidden h-20 rounded-2xl border border-slate-200 bg-white p-4 sm:block">
          <div className="h-3 w-16 rounded bg-slate-200" />
          <div className="mt-3 h-6 w-12 rounded bg-slate-200" />
        </div>
      </div>

      {/* Card list skeletons */}
      {[1, 2, 3].map((item) => (
        <div
          key={item}
          className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
            <div className="h-4 w-32 rounded bg-slate-200" />
            <div className="h-4 w-14 rounded-full bg-slate-200" />
          </div>
          <div className="space-y-3 px-4 py-3.5">
            <div className="h-4 w-48 rounded bg-slate-200" />
            <div className="h-3 w-36 rounded bg-slate-200/80" />
            <div className="h-14 rounded-xl bg-slate-100" />
          </div>
          <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-3">
            <div className="h-10 w-full rounded-xl bg-slate-200" />
          </div>
        </div>
      ))}
    </div>
  );
}
