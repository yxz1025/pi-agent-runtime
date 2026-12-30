import { randomUUID } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import type { WidgetModule, WidgetRecord } from "../types.ts";

const VALID_MODULES: readonly WidgetModule[] = [
  "diagram",
  "chart",
  "interactive",
  "mockup",
  "art",
];

const BASE_DESIGN_GUIDE = [
  "# Visual Widget Design System",
  "- Output a raw SVG (`<svg viewBox=\"0 0 680 H\" ...>...</svg>`) or self-contained HTML fragment (NO `<!DOCTYPE>`, `<html>`, `<head>`, `<body>` tags).",
  "- Never use `localStorage`, `sessionStorage`, or `position: fixed`.",
  "- Use the host CSS variables for cohesive light-mode styling:",
  "  - `--bg: #ffffff`, `--surface: #f8fafc`, `--text: #0f172a`, `--muted: #64748b`, `--border: #e2e8f0`, `--accent: #2563eb`, `--success: #059669`, `--warn: #d97706`, `--danger: #dc2626`.",
  "- Keep typography clean (`-apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Segoe UI\", sans-serif`), generous whitespace, and clear visual hierarchy.",
].join("\n");

const MODULE_GUIDES: Record<WidgetModule, string> = {
  diagram: [
    "## Module: diagram (SVG Architecture / Flow / Sequence)",
    "- Use a single `<svg viewBox=\"0 0 680 H\" width=\"100%\" xmlns=\"http://www.w3.org/2000/svg\">` with explicit height `H` (e.g. 280-520).",
    "- Use rounded rectangles (`rx=\"10\"`), soft fills (`#f8fafc`, `#eff6ff`, `#ecfdf5`, `#fffbeb`), subtle 1.5px borders, and `<defs><marker id=\"arrow\">` for clean directional arrows.",
    "- Keep labels concise (Chinese or English), font-size 12-14px, avoid overlapping text or cramped boxes.",
  ].join("\n"),
  chart: [
    "## Module: chart (Data Visualization / KPI Dashboard)",
    "- Prefer pure inline SVG charts or HTML+SVG/Canvas charts with zero external network dependency (works offline in enterprise intranets!).",
    "- Include clear title, axis labels / value callouts directly on bars/points, legend, and top KPI summary cards when helpful.",
    "- Use an accessible, harmonious palette: `#2563eb`, `#059669`, `#d97706`, `#7c3aed`, `#0891b2`, `#e11d48`.",
  ].join("\n"),
  interactive: [
    "## Module: interactive (Interactive HTML Widget)",
    "- Return a self-contained HTML fragment with `<style>` + markup + inline `<script>`.",
    "- Great for filterable tables, calculators, sliders, tab-switched comparisons, and interactive timelines.",
    "- Keep state in plain JS variables (no `localStorage`), and style controls cleanly with `--border`, `--surface`, `--accent`.",
  ].join("\n"),
  mockup: [
    "## Module: mockup (UI Wireframe / Product Mockup)",
    "- Build a clean HTML/CSS or SVG UI mockup with realistic labels, cards, buttons, and status badges.",
    "- Use `max-width: 100%` and avoid fixed viewport heights.",
  ].join("\n"),
  art: [
    "## Module: art (SVG Illustration / Visual Explainer)",
    "- Single `<svg viewBox=\"0 0 680 H\">` with clean geometric composition, gradients in `<defs>`, and crisp contrast.",
  ].join("\n"),
};

function normalizeModules(value: unknown): WidgetModule[] {
  let raw: string[] = [];
  if (Array.isArray(value)) {
    raw = value.map((v) => String(v).trim().toLowerCase());
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          raw = parsed.map((v) => String(v).trim().toLowerCase());
        }
      } catch {
        raw = trimmed.split(",").map((s) => s.trim().toLowerCase());
      }
    } else {
      raw = trimmed.split(",").map((s) => s.trim().toLowerCase());
    }
  }
  const filtered = raw.filter((m): m is WidgetModule =>
    (VALID_MODULES as readonly string[]).includes(m),
  );
  return filtered.length > 0 ? [...new Set(filtered)] : ["chart", "diagram"];
}

export function createWidgetTools(
  onWidgetCreated?: (widget: WidgetRecord) => void,
): AgentTool<any>[] {
  const widgetGuidelinesTool: AgentTool<any> = {
    name: "widget_guidelines",
    label: "Widget Design Guidelines",
    description:
      "Load design guidelines (CSS variables, SVG/HTML layout rules, chart patterns) before your first `show_widget` call. Do not narrate this internal setup step to the user.",
    parameters: Type.Object({
      modules: Type.Union(
        [Type.Array(Type.String()), Type.String()],
        {
          description:
            "One or more modules to load: diagram, chart, interactive, mockup, art.",
        },
      ),
    }),
    async execute(_toolCallId, rawParams) {
      const params = rawParams as { modules: string[] | string };
      const mods = normalizeModules(params.modules);
      const text = [
        BASE_DESIGN_GUIDE,
        ...mods.map((m) => MODULE_GUIDES[m]),
      ].join("\n\n");
      return {
        content: [{ type: "text", text }],
        details: { modules: mods },
      };
    },
  };

  const showWidgetTool: AgentTool<any> = {
    name: "show_widget",
    label: "Show Visual Widget",
    description:
      "Render an inline visual widget — SVG diagram, data chart, UI mockup, or interactive HTML widget — alongside your text answer. Call `widget_guidelines` before your first `show_widget` call. `widget_code` must be a raw SVG or HTML fragment (no DOCTYPE/html/head/body).",
    parameters: Type.Object({
      title: Type.String({
        description: "Short descriptive title for the visual widget",
      }),
      widget_code: Type.String({
        description:
          "Raw SVG (<svg viewBox=\"0 0 680 H\">...</svg>) or self-contained HTML fragment. No DOCTYPE, html, head, or body tags.",
      }),
      module: Type.Optional(
        Type.Union(
          [
            Type.Literal("diagram"),
            Type.Literal("chart"),
            Type.Literal("interactive"),
            Type.Literal("mockup"),
            Type.Literal("art"),
          ],
          { description: "Visual category: diagram | chart | interactive | mockup | art" },
        ),
      ),
    }),
    async execute(_toolCallId, rawParams) {
      const params = rawParams as {
        title: string;
        widget_code: string;
        module?: WidgetModule;
      };
      const code = (params.widget_code ?? "").trim();
      if (!code) {
        throw new Error("[show_widget] widget_code is required.");
      }
      if (/^\s*(<!doctype|<html\b|<head\b|<body\b)/i.test(code)) {
        throw new Error(
          "[show_widget] widget_code must be a raw SVG or HTML fragment without DOCTYPE/html/head/body.",
        );
      }
      if (/\b(localStorage|sessionStorage)\b/.test(code)) {
        throw new Error(
          "[show_widget] localStorage/sessionStorage is unavailable in the widget sandbox.",
        );
      }
      if (/position\s*:\s*fixed/i.test(code)) {
        throw new Error(
          "[show_widget] position: fixed is incompatible with auto-sized widget height.",
        );
      }

      const isSvg = /^<svg[\s>]/i.test(code) && /<\/svg>\s*$/i.test(code);
      const renderMode: "svg" | "html" = isSvg ? "svg" : "html";
      const module: WidgetModule =
        params.module ?? (isSvg ? "diagram" : "interactive");
      const title = (params.title ?? "").trim().slice(0, 80) || "可视化图表";

      const widget: WidgetRecord = {
        id: `wdg_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        title,
        module,
        renderMode,
        code,
        createdAt: new Date().toISOString(),
      };
      onWidgetCreated?.(widget);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              widgetId: widget.id,
              title: widget.title,
              module: widget.module,
              renderMode: widget.renderMode,
              message: "Widget emitted for inline rendering.",
            }),
          },
        ],
        details: { widgetId: widget.id, title: widget.title, module: widget.module, renderMode },
      };
    },
  };

  return [widgetGuidelinesTool, showWidgetTool];
}
