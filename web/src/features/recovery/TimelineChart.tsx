import type { ReactNode } from "react";
import { fmtNum } from "@/shared/lib/format";
import { axisTicks, lineSegments } from "./timeline";

const HEIGHT = 84;

const TOP = 8; // room for a dot or a label on the first gridline

const BASELINE = HEIGHT - 14; // the last gridline; dashes for missing days sit below it

const COLOR = "var(--system-blue)";

type TimelineChartProps = {
  title: string;
  unit: string;
  readout: ReactNode;
  values: readonly (number | null)[];
  kind: "bars" | "line";
  selected: number;
  /** Days that count as present without a value, such as a workout with no lifted volume. */
  marked?: readonly boolean[];
  empty: string;
};

/**
 * One measure over the timeline's days, on its own scale. Horizontal positions are percentages, so
 * stacked charts line up at any width without stretching text or dots. LineChart spaces points by
 * their own first and last date and joins across gaps, so it cannot share an axis or show one.
 */
export function TimelineChart({
  title,
  unit,
  readout,
  values,
  kind,
  selected,
  marked,
  empty,
}: TimelineChartProps) {
  const present = values.filter((value) => value !== null);

  return (
    <div className="pt-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-sm font-medium">
          {title} <span className="font-normal text-muted-foreground">· {unit}</span>
        </h3>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{readout}</span>
      </div>
      {present.length > 0 ? (
        <Plot values={values} kind={kind} selected={selected} marked={marked} />
      ) : (
        <p className="flex h-21 items-center justify-center text-center text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </div>
  );
}

type PlotProps = Pick<TimelineChartProps, "values" | "kind" | "selected" | "marked">;

function Plot({ values, kind, selected, marked }: PlotProps) {
  const ticks = axisTicks(
    values.filter((value) => value !== null),
    kind === "bars",
  );

  const bottom = ticks[0];
  const span = (ticks.at(-1) ?? 1) - bottom;
  const x = (index: number) => `${((index + 0.5) / values.length) * 100}%`;
  const y = (value: number) => TOP + (1 - (value - bottom) / span) * (BASELINE - TOP);

  // The day buttons over the chart announce these values, so the drawing itself stays silent.
  return (
    <div className="flex" aria-hidden="true">
      <svg className="w-12 flex-none" height={HEIGHT}>
        {ticks.map((tick) => (
          <text
            key={tick}
            x="85%"
            y={y(tick)}
            dy="0.35em"
            textAnchor="end"
            className="fill-muted-foreground text-xs tabular-nums"
          >
            {fmtNum(tick)}
          </text>
        ))}
      </svg>
      <svg className="min-w-0 flex-1" height={HEIGHT}>
        {ticks.map((tick) => (
          <line key={tick} x1="0" x2="100%" y1={y(tick)} y2={y(tick)} stroke="var(--chart-grid)" />
        ))}
        {kind === "line" &&
          lineSegments(values).map(([from, to]) => (
            <line
              key={to.index}
              data-slot="segment"
              x1={x(from.index)}
              y1={y(from.value)}
              x2={x(to.index)}
              y2={y(to.value)}
              stroke={COLOR}
              strokeWidth="2"
              strokeLinecap="round"
            />
          ))}
        {values.map((value, index) =>
          kind === "line" ? (
            <LineMark
              // oxlint-disable-next-line react/no-array-index-key -- The position is the calendar day.
              key={index}
              x={x(index)}
              left={x(index - 0.3)}
              right={x(index + 0.3)}
              y={value === null ? null : y(value)}
              selected={index === selected}
            />
          ) : (
            <BarMark
              // oxlint-disable-next-line react/no-array-index-key -- The position is the calendar day.
              key={index}
              x={x(index)}
              left={x(index - 0.32)}
              width={`${(0.64 / values.length) * 100}%`}
              top={value === null ? null : y(value)}
              marked={marked?.[index] === true}
            />
          ),
        )}
      </svg>
    </div>
  );
}

type LineMarkProps = {
  x: string;
  left: string;
  right: string;
  y: number | null;
  selected: boolean;
};

function LineMark({ x, left, right, y, selected }: LineMarkProps) {
  if (y === null) {
    return (
      <line
        data-slot="not-received"
        x1={left}
        x2={right}
        y1={HEIGHT - 4}
        y2={HEIGHT - 4}
        stroke="var(--muted-foreground)"
        strokeWidth="2"
      />
    );
  }

  return (
    <circle
      cx={x}
      cy={y}
      r={selected ? 5 : 2.5}
      fill={COLOR}
      stroke="var(--card)"
      strokeWidth={selected ? 2 : 0}
    />
  );
}

type BarMarkProps = {
  x: string;
  left: string;
  width: string;
  top: number | null;
  marked: boolean;
};

function BarMark({ x, left, width, top, marked }: BarMarkProps) {
  if (top !== null) {
    return <rect x={left} width={width} y={top} height={BASELINE - top} rx="1.5" fill={COLOR} />;
  }

  return marked ? (
    <circle cx={x} cy={BASELINE - 4} r="3" fill="var(--card)" stroke={COLOR} strokeWidth="1.5" />
  ) : null;
}
