import React, { useState } from "react";

export interface HeatmapDay {
  date: string; // YYYY-MM-DD
  count: number;
  label: string;
}

export function ActivityHeatmap({ days }: { days: HeatmapDay[] }) {
  const [hovered, setHovered] = useState<HeatmapDay | null>(null);

  // Organize into columns of 7 days (GitHub-style)
  const weeks: HeatmapDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  const getCellColor = (count: number) => {
    if (count === 0) return "bg-[var(--surface-secondary)] border-[var(--border)]";
    if (count === 1) return "bg-primary/30 border-primary/40";
    if (count === 2) return "bg-primary/55 border-primary/65";
    if (count === 3) return "bg-primary/80 border-primary/90";
    return "bg-emerald-500 border-emerald-400";
  };

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto pb-2">
        <div className="inline-flex gap-1.5 min-w-max">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1.5">
              {week.map((day) => (
                <button
                  key={day.date}
                  type="button"
                  onMouseEnter={() => setHovered(day)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(day)}
                  onBlur={() => setHovered(null)}
                  aria-label={`${day.label}: ${day.count} ${day.count === 1 ? "activity" : "activities"}`}
                  className={`h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-[4px] border transition-transform hover:scale-125 focus:outline-none focus:ring-2 focus:ring-primary/50 cursor-pointer ${getCellColor(day.count)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <span className="min-h-[18px]">
          {hovered ? (
            <>
              <strong className="text-[var(--text-primary)]">{hovered.label}</strong>: {hovered.count}{" "}
              {hovered.count === 1 ? "recorded activity" : "recorded activities"}
            </>
          ) : (
            "Hover or focus a square to inspect daily activity"
          )}
        </span>

        <div className="flex items-center space-x-1.5">
          <span>Less</span>
          <span className="h-3 w-3 rounded-[3px] border bg-[var(--surface-secondary)] border-[var(--border)]" />
          <span className="h-3 w-3 rounded-[3px] border bg-primary/30 border-primary/40" />
          <span className="h-3 w-3 rounded-[3px] border bg-primary/55 border-primary/65" />
          <span className="h-3 w-3 rounded-[3px] border bg-primary/80 border-primary/90" />
          <span className="h-3 w-3 rounded-[3px] border bg-emerald-500 border-emerald-400" />
          <span>More</span>
        </div>
      </div>
    </div>
  );
}

export interface ScorePoint {
  label: string;
  score: number;
  topic: string;
}

export function ScoreTrendLineChart({ points }: { points: ScorePoint[] }) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <p className="text-sm text-[var(--text-muted)] py-8 text-center">
        No quiz score history yet. Complete a quiz to see your score progression.
      </p>
    );
  }

  const width = 520;
  const height = 190;
  const padX = 36;
  const padY = 22;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const coords = points.map((pt, idx) => {
    const x = points.length === 1 ? padX + plotW / 2 : padX + (idx / (points.length - 1)) * plotW;
    const y = padY + plotH - (Math.min(100, Math.max(0, pt.score)) / 100) * plotH;
    return { ...pt, x, y };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x} ${padY + plotH} L ${coords[0].x} ${padY + plotH} Z`
      : "";

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible" role="img" aria-label="Quiz score progression line chart">
        <defs>
          <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7C5CFF" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#7C5CFF" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0, 50, 100].map((tick) => {
          const y = padY + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line x1={padX} y1={y} x2={width - padX} y2={y} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="4 4" />
              <text x={padX - 8} y={y + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity="0.55">
                {tick}%
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#scoreAreaGrad)" />}
        {coords.length > 1 && (
          <path d={linePath} fill="none" stroke="#7C5CFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        )}

        {coords.map((c, idx) => (
          <g key={idx}>
            <circle
              cx={c.x}
              cy={c.y}
              r={activeIdx === idx ? 7 : 5}
              fill="#7C5CFF"
              stroke="#ffffff"
              strokeWidth="2"
              className="cursor-pointer transition-all"
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseLeave={() => setActiveIdx(null)}
            />
          </g>
        ))}
      </svg>

      <div className="text-xs text-[var(--text-muted)] text-center min-h-[18px]">
        {activeIdx !== null && coords[activeIdx] ? (
          <>
            <strong className="text-[var(--text-primary)]">{coords[activeIdx].topic}</strong> ·{" "}
            <span className="font-mono font-bold text-primary">{coords[activeIdx].score}%</span> ({coords[activeIdx].label})
          </>
        ) : (
          `Showing ${points.length} recent ${points.length === 1 ? "attempt" : "attempts"}`
        )}
      </div>
    </div>
  );
}

export interface TopicBarItem {
  topic: string;
  average: number;
  attempts: number;
}

export function TopicBarChart({ items }: { items: TopicBarItem[] }) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-[var(--text-muted)] py-6 text-center">
        Topic-wise breakdown will appear once you complete quizzes.
      </p>
    );
  }

  return (
    <div className="space-y-3.5">
      {items.slice(0, 6).map((item) => {
        const barColor =
          item.average >= 80
            ? "bg-emerald-500"
            : item.average >= 50
              ? "bg-primary"
              : "bg-amber-500";
        return (
          <div key={item.topic} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
              <span className="font-semibold text-[var(--text-primary)] truncate">{item.topic}</span>
              <span className="font-mono font-bold text-[var(--text-secondary)] shrink-0">
                {item.average}% <span className="text-[var(--text-muted)] font-normal">({item.attempts})</span>
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[var(--background)] border border-[var(--border)] overflow-hidden">
              <div className={`h-full rounded-full transition-all duration-500 ${barColor}`} style={{ width: `${item.average}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface ResultDistribution {
  strong: number; // >= 80%
  developing: number; // 50-79%
  needsReview: number; // < 50%
}

export function ResultDonutChart({ data }: { data: ResultDistribution }) {
  const total = data.strong + data.developing + data.needsReview;
  if (total === 0) {
    return (
      <p className="text-sm text-[var(--text-muted)] py-6 text-center">
        No assessment results yet to visualize.
      </p>
    );
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  const segments = [
    { label: "Strong (≥80%)", value: data.strong, color: "#10b981" },
    { label: "Developing (50–79%)", value: data.developing, color: "#7c5cff" },
    { label: "Needs Review (<50%)", value: data.needsReview, color: "#f59e0b" },
  ];

  let offset = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6 justify-center py-2">
      <div className="relative h-36 w-36 shrink-0">
        <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" role="img" aria-label="Assessment result distribution chart">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="16" />
          {segments.map((seg) => {
            if (seg.value === 0) return null;
            const dash = (seg.value / total) * circumference;
            const el = (
              <circle
                key={seg.label}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-extrabold text-[var(--text-primary)]">{total}</span>
          <span className="text-[11px] text-[var(--text-muted)]">Quizzes</span>
        </div>
      </div>

      <div className="space-y-2.5 text-sm w-full sm:w-auto">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center space-x-2 text-[var(--text-secondary)]">
              <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
              <span>{seg.label}</span>
            </span>
            <span className="font-mono font-bold text-[var(--text-primary)]">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
