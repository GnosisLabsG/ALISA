// src/components/session/whiteboard/TableRenderer.tsx

"use client";

interface TableRendererProps {
  content: string; // raw HTML table string
  title?: string;
}

export function TableRenderer({ content, title }: TableRendererProps) {
  return (
    <div className="space-y-3">
      {title && (
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
          {title}
        </h3>
      )}
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-700">
        <div
          className={`
            whiteboard-table text-sm
            [&_table]:w-full [&_table]:border-collapse
            [&_thead]:bg-zinc-50 dark:[&_thead]:bg-zinc-800/60
            [&_th]:border-b [&_th]:border-zinc-200 [&_th]:px-4 [&_th]:py-2.5
            [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase
            [&_th]:tracking-wider [&_th]:text-zinc-500 dark:[&_th]:border-zinc-700
            dark:[&_th]:text-zinc-400
            [&_td]:border-b [&_td]:border-zinc-100 [&_td]:px-4 [&_td]:py-2.5
            [&_td]:text-zinc-700 dark:[&_td]:border-zinc-800 dark:[&_td]:text-zinc-300
            [&_tr:last-child_td]:border-b-0
            [&_tr:hover]:bg-zinc-50/50 dark:[&_tr:hover]:bg-zinc-800/30
            [&_caption]:py-2 [&_caption]:text-xs [&_caption]:text-zinc-400
          `}
          dangerouslySetInnerHTML={{ __html: content }}
        />
      </div>
    </div>
  );
}