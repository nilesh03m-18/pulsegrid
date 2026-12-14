"use client";

import type {
  TelemetryRange,
  TelemetrySeriesPoint,
  TelemetrySummary,
} from "@pulsegrid/shared";
import { useMemo, useState, type ReactNode } from "react";
import { formatUtcShort } from "../../lib/format";
import { computeLatencyChartModel } from "../../lib/telemetry-math";

export interface LatencyChartProps {
  readonly series: readonly TelemetrySeriesPoint[];
  readonly summary: TelemetrySummary;
  readonly range: TelemetryRange;
}

export function LatencyChart({
  series,
  summary,
  range,
}: LatencyChartProps): ReactNode {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const model = useMemo(
    () =>
      computeLatencyChartModel({
        series,
        summary,
        width: 860,
        height: 260,
      }),
    [series, summary],
  );

  const activePoint =
    hoveredIndex !== null ? model.points[hoveredIndex] ?? null : null;

  return (
    <section
      aria-label="Latency Time-Series Chart"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232830] px-4 py-3">
        <div>
          <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
            LATENCY TIME-SERIES ({range.toUpperCase()})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-zinc-300">
            <span className="h-0.5 w-3 bg-[#FF5500]" />
            AVG MS
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#10B981]">
            <span className="h-0.5 w-3 border-t border-dashed border-[#10B981]" />
            P50 {summary.p50Ms !== null ? `${Math.round(summary.p50Ms)}` : "--"}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#F59E0B]">
            <span className="h-0.5 w-3 border-t border-dashed border-[#F59E0B]" />
            P95 {summary.p95Ms !== null ? `${Math.round(summary.p95Ms)}` : "--"}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#EF4444]">
            <span className="h-0.5 w-3 border-t border-dashed border-[#EF4444]" />
            P99 {summary.p99Ms !== null ? `${Math.round(summary.p99Ms)}` : "--"}
          </span>
        </div>
      </div>

      <div className="relative p-4">
        {model.points.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center rounded-[2px] border border-[#232830] bg-[#0B0D0F] font-mono text-xs text-zinc-500 uppercase">
            NO TELEMETRY SAMPLES IN {range.toUpperCase()} WINDOW
          </div>
        ) : (
          <div className="relative">
            {activePoint !== null ? (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-1.5 font-mono text-[11px] tabular-nums">
                <span className="text-zinc-300">
                  {formatUtcShort(activePoint.bucket)} UTC
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[#FF5500]">
                    AVG {Math.round(activePoint.avgTotalMs)} ms
                  </span>
                  <span className="text-zinc-400">
                    MIN {Math.round(activePoint.minTotalMs)} ms
                  </span>
                  <span className="text-zinc-400">
                    MAX {Math.round(activePoint.maxTotalMs)} ms
                  </span>
                  <span
                    className={
                      activePoint.hasFailures ? "text-[#EF4444]" : "text-[#10B981]"
                    }
                  >
                    {activePoint.upChecks}/{activePoint.totalChecks} UP
                  </span>
                </div>
              </div>
            ) : (
              <div className="mb-2 flex items-center justify-between rounded-[2px] border border-[#232830]/60 bg-[#0B0D0F]/60 px-3 py-1.5 font-mono text-[10px] text-zinc-500 uppercase">
                <span>HOVER PLOT TO INSPECT BUCKET TELEMETRY</span>
                <span className="tabular-nums">
                  {model.points.length} TIME BUCKETS
                </span>
              </div>
            )}

            <svg
              viewBox={`0 0 ${String(model.width)} ${String(model.height)}`}
              className="h-auto w-full select-none rounded-[2px] border border-[#232830] bg-[#0B0D0F]"
              role="img"
              aria-label="Monitor response latency chart"
              onMouseLeave={() => setHoveredIndex(null)}
            >
              {/* Horizontal hairline gridlines & Y ticks */}
              {model.yTicks.map((tick) => (
                <g key={tick.valueMs}>
                  <line
                    x1={model.padLeft}
                    y1={tick.y}
                    x2={model.width - model.padRight}
                    y2={tick.y}
                    stroke="#232830"
                    strokeWidth="1"
                  />
                  <text
                    x={model.padLeft - 8}
                    y={tick.y + 3}
                    textAnchor="end"
                    fill="#71717A"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                  >
                    {tick.valueMs}
                  </text>
                </g>
              ))}

              {/* Vertical guide gridlines */}
              {model.points.length > 4
                ? [0.25, 0.5, 0.75].map((ratio) => {
                    const gx =
                      model.padLeft +
                      ratio *
                        (model.width - model.padLeft - model.padRight);
                    return (
                      <line
                        key={ratio}
                        x1={gx}
                        y1={model.padTop}
                        x2={gx}
                        y2={model.height - model.padBottom}
                        stroke="#1A1E25"
                        strokeWidth="1"
                      />
                    );
                  })
                : null}

              {/* Min/Max envelope band */}
              {model.envelopePolygon.length > 0 ? (
                <polygon
                  points={model.envelopePolygon}
                  fill="#FF5500"
                  fillOpacity="0.08"
                />
              ) : null}

              {/* Percentile reference rails */}
              {model.markers.map((marker) => (
                <g key={marker.label}>
                  <line
                    x1={model.padLeft}
                    y1={marker.y}
                    x2={model.width - model.padRight}
                    y2={marker.y}
                    stroke={marker.color}
                    strokeWidth="1"
                    strokeDasharray="4 4"
                    strokeOpacity="0.7"
                  />
                  <text
                    x={model.width - model.padRight + 6}
                    y={marker.y + 3}
                    fill={marker.color}
                    fontSize="9"
                    fontFamily="var(--font-mono)"
                  >
                    {marker.label}
                  </text>
                </g>
              ))}

              {/* Average latency polyline */}
              {model.points.length > 1 ? (
                <polyline
                  fill="none"
                  stroke="#FF5500"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={model.polylinePoints}
                />
              ) : null}

              {/* Data points & failure indicators */}
              {model.points.map((point) => {
                const isActive = hoveredIndex === point.index;
                return (
                  <g key={point.bucket}>
                    {isActive ? (
                      <line
                        x1={point.x}
                        y1={model.padTop}
                        x2={point.x}
                        y2={model.height - model.padBottom}
                        stroke="#52525B"
                        strokeWidth="1"
                      />
                    ) : null}

                    {point.hasFailures || isActive || model.points.length === 1 ? (
                      <circle
                        cx={point.x}
                        cy={point.yAvg}
                        r={isActive ? 4 : 3}
                        fill={point.hasFailures ? "#EF4444" : "#FF5500"}
                        stroke="#0B0D0F"
                        strokeWidth="1"
                      />
                    ) : null}

                    {/* Wide invisible hit target */}
                    <rect
                      x={point.x - Math.max(4, (model.width - model.padLeft - model.padRight) / Math.max(2, model.points.length * 2))}
                      y={model.padTop}
                      width={Math.max(
                        8,
                        (model.width - model.padLeft - model.padRight) /
                          Math.max(1, model.points.length),
                      )}
                      height={model.height - model.padTop - model.padBottom}
                      fill="transparent"
                      onMouseEnter={() => setHoveredIndex(point.index)}
                    />
                  </g>
                );
              })}

              {/* X-axis start/mid/end UTC labels */}
              {model.points[0] !== undefined ? (
                <text
                  x={model.padLeft}
                  y={model.height - 9}
                  textAnchor="start"
                  fill="#71717A"
                  fontSize="9"
                  fontFamily="var(--font-mono)"
                >
                  {formatUtcShort(model.points[0].bucket)} UTC
                </text>
              ) : null}
              {model.points.length > 2 ? (
                <text
                  x={
                    model.padLeft +
                    (model.width - model.padLeft - model.padRight) / 2
                  }
                  y={model.height - 9}
                  textAnchor="middle"
                  fill="#71717A"
                  fontSize="9"
                  fontFamily="var(--font-mono)"
                >
                  {formatUtcShort(
                    model.points[Math.floor(model.points.length / 2)]?.bucket,
                  )}{" "}
                  UTC
                </text>
              ) : null}
              {model.points.length > 1 ? (
                <text
                  x={model.width - model.padRight}
                  y={model.height - 9}
                  textAnchor="end"
                  fill="#71717A"
                  fontSize="9"
                  fontFamily="var(--font-mono)"
                >
                  {formatUtcShort(model.points[model.points.length - 1]?.bucket)}{" "}
                  UTC
                </text>
              ) : null}
            </svg>
          </div>
        )}
      </div>
    </section>
  );
}
