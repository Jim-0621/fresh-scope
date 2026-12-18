import "./style.css";

type Event = {
  id: number;
  announced_on: string;
  effective_at: string | null;
  is_no_change: number;
  price_89: number | null;
  price_92: number | null;
  price_95: number | null;
  price_0: number | null;
  price_m10: number | null;
  source_url: string;
};

type FuelData = { events: Event[]; lastSuccessAt: string | null };
const modelProviders = { Anthropic: "Claude", OpenAI: "GPT", Google: "Gemini" } as const;
type ModelProvider = keyof typeof modelProviders;

type CatalogModel = {
  id: string;
  name: string;
  provider: ModelProvider;
  createdAt?: string | null;
  contextLength?: number | null;
  inputPriceUsdPerMillionTokens?: number | null;
  outputPriceUsdPerMillionTokens?: number | null;
  reasoning?: boolean;
  effort?: string | null;
  intelligenceIndex?: number | null;
  indexEstimated?: boolean;
  taskCostUsd?: number | null;
  costEfficiency?: number | null;
  timePerTaskSeconds?: number | null;
  outputTokensPerSecond?: number | null;
  raw?: Record<string, unknown> | null;

};
type ModelCatalog = { source: string; retrievedAt: string; models: CatalogModel[] };
type BenchmarkModel = {
  slug: string;
  name: string;
  provider: ModelProvider;
  releaseDate: string | null;
  reasoning: boolean;
  effort: string | null;
  intelligenceIndex: number | null;
  indexEstimated: boolean;
  taskCostUsd: number | null;
  inputPriceUsdPerMillionTokens: number | null;
  outputPriceUsdPerMillionTokens: number | null;
  contextWindowTokens: number | null;
  timePerTaskSeconds: number | null;
  outputTokensPerSecond: number | null;
};
type ModelBaseline = { source: string; sourceUrl: string; retrievedAt: string; models: BenchmarkModel[] };
type ModelStore = { baseline: ModelBaseline | null; currentCatalog: ModelCatalog | null; previousCatalog: ModelCatalog | null; historicalModels?: CatalogModel[]; storage: string };

const root = document.querySelector<HTMLDivElement>("#app")!;
function chartLayout(width: number) {
  const compact = width < 500;
  return { width, height: compact ? 212 : 246, pad: { top: 12, right: 12, bottom: 32, left: compact ? 36 : 42 } };
}
const firstYear = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date())) - 2;
const firstDate = `${firstYear}-01-01`;
const availableYears = [String(firstYear + 2), String(firstYear + 1), String(firstYear)];
const modelSortKeys = ["name", "provider", "intelligence", "cost", "efficiency", "context"] as const;
type ModelSortKey = (typeof modelSortKeys)[number];
type ModelSortDirection = "asc" | "desc";
type FilterPreferences = {
  year: string;
  fuel: "price_92" | "price_95" | "price_0";
  modelProvider: "all" | ModelProvider;
  rankingProvider: "all" | ModelProvider;
  rankingQuery: string;
  excludedChartModelIds: string[];
  modelSearchQuery: string;
  modelSortKey: ModelSortKey;
  modelSortDirection: ModelSortDirection;
  modelMinIntelligence: number | null;
};
const FILTER_PREFERENCES_KEY = "fresh-scope:filters:v1";
function readFilterPreferences(): Partial<FilterPreferences> {
  try {
    const saved = localStorage.getItem(FILTER_PREFERENCES_KEY);
    const value = saved ? JSON.parse(saved) : null;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
const savedFilters = readFilterPreferences();
let selectedYear = typeof savedFilters.year === "string" && availableYears.includes(savedFilters.year) ? savedFilters.year : availableYears[0];
let selectedFuel: FilterPreferences["fuel"] = savedFilters.fuel === "price_92" || savedFilters.fuel === "price_0" ? savedFilters.fuel : "price_95";
let fuelData: FuelData = { events: [], lastSuccessAt: null };
let loadError: string | null = null;
let activePage: "fuel" | "models" = window.location.hash === "#models" ? "models" : "fuel";
let selectedModelProvider: FilterPreferences["modelProvider"] = savedFilters.modelProvider && Object.hasOwn(modelProviders, savedFilters.modelProvider) ? savedFilters.modelProvider : "all";
let rankingProvider: FilterPreferences["rankingProvider"] = savedFilters.rankingProvider && Object.hasOwn(modelProviders, savedFilters.rankingProvider) ? savedFilters.rankingProvider : "all";
let rankingQuery = typeof savedFilters.rankingQuery === "string" ? savedFilters.rankingQuery.slice(0, 120) : "";
let modelSortKey: ModelSortKey = modelSortKeys.includes(savedFilters.modelSortKey as ModelSortKey) ? savedFilters.modelSortKey! : "efficiency";
let modelSortDirection: ModelSortDirection = savedFilters.modelSortDirection === "asc" ? "asc" : "desc";
let modelMinIntelligence = typeof savedFilters.modelMinIntelligence === "number" && Number.isFinite(savedFilters.modelMinIntelligence) && savedFilters.modelMinIntelligence >= 0 ? savedFilters.modelMinIntelligence : null;
let excludedChartModelIds = new Set(Array.isArray(savedFilters.excludedChartModelIds)
  ? savedFilters.excludedChartModelIds.filter((id): id is string => typeof id === "string").map((id) => id.toLowerCase())
  : []);
let historicalModels: CatalogModel[] = [];
let modelSelectorOpen = false;
let modelSearchQuery = typeof savedFilters.modelSearchQuery === "string" ? savedFilters.modelSearchQuery.slice(0, 120) : "";
let modelCatalog: ModelCatalog | null = null;
let benchmarkModels: CatalogModel[] = [];
let benchmarkRetrievedAt: string | null = null;
let modelDataState: "not-loaded" | "loading" | "ready" | "unavailable" = "not-loaded";
let modelStorePromise: Promise<void> | null = null;
let modelCatalogDiff: { firstSync: boolean; added: CatalogModel[]; removed: CatalogModel[]; changed: { model: CatalogModel; field: string; before: string; after: string }[] } | null = null;
let modelCatalogError: string | null = null;
let modelCatalogLoading = false;

function saveFilterPreferences() {
  try {
    localStorage.setItem(FILTER_PREFERENCES_KEY, JSON.stringify({
      year: selectedYear,
      fuel: selectedFuel,
      modelProvider: selectedModelProvider,
      rankingProvider,
      rankingQuery,
      excludedChartModelIds: [...excludedChartModelIds],
      modelSearchQuery,
      modelSortKey,
      modelSortDirection,
      modelMinIntelligence,
    } satisfies FilterPreferences));
  } catch {
    // Filtering still works when browser storage is unavailable.
  }
}

const fuelNames = { price_92: "92 号汽油", price_95: "95 号汽油", price_0: "0 号柴油" };
const formatPrice = (price: number | null) => (price == null ? "—" : price.toFixed(2));
const formatDate = (value: string | null) => {
  if (!value) return "尚未同步";
  const date = new Date(value);
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
};
const formatShortDate = (value: string) => value.slice(5).replace("-", ".");
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const formatMoney = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const decimals = value >= 1 ? 2 : value >= 0.1 ? 3 : value >= 0.01 ? 4 : value >= 0.001 ? 5 : 7;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: Math.min(2, decimals), maximumFractionDigits: decimals })}`;
};
const formatTokens = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("zh-CN").format(value);
function compareModelCatalog(previous: ModelCatalog | null, current: ModelCatalog) {
  if (!previous) return { firstSync: true, added: [], removed: [], changed: [] };

  const oldModels = filterClientModels(previous.models);
  const currentModels = filterClientModels(current.models);
  const oldById = new Map(oldModels.map((model) => [model.id.toLowerCase(), model]));
  const currentById = new Map(currentModels.map((model) => [model.id.toLowerCase(), model]));
  const added = currentModels.filter((model) => !oldById.has(model.id.toLowerCase()));
  const removed = oldModels.filter((model) => !currentById.has(model.id.toLowerCase()));
  const changed: { model: CatalogModel; field: string; before: string; after: string }[] = [];
  const fields: { key: keyof CatalogModel; label: string; format: (value: CatalogModel[keyof CatalogModel]) => string }[] = [
    { key: "name", label: "名称", format: (value) => String(value ?? "—") },
    { key: "contextLength", label: "上下文长度", format: (value) => formatTokens(value as number | null) },
    { key: "inputPriceUsdPerMillionTokens", label: "输入价 / 百万 token", format: (value) => formatMoney(value as number | null) },
    { key: "outputPriceUsdPerMillionTokens", label: "输出价 / 百万 token", format: (value) => formatMoney(value as number | null) },
  ];
  currentModels.forEach((model) => {
    const before = oldById.get(model.id.toLowerCase());
    if (!before) return;
    fields.forEach(({ key, label, format }) => {
      if (before[key] !== model[key]) changed.push({ model, field: label, before: format(before[key]), after: format(model[key]) });
    });
  });
  return { firstSync: false, added, removed, changed };
}
function providerLabel(provider: CatalogModel["provider"]) {
  return modelProviders[provider];
}

function filterClientModels(models: CatalogModel[]) {
  return models.filter((model) => {
    const [namespace, slug, ...variants] = model.id.toLowerCase().split("/");
    const name = cleanModelName(model.name);
    return !variants.length && Boolean(slug) && isTextModel(`${slug ?? ""} ${name}`) && isStandardClientModelSlug(slug ?? "", name) &&
      namespace === model.provider.toLowerCase();
  }).map((model) => ({ ...model, name: cleanModelName(model.name) }));
}

function cleanModelName(value: string) {
  return value.replace(/&#x([\da-f]+);/gi, (_, hex: string) => {
    const codePoint = parseInt(hex, 16);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
  }).replace(/&#(\d+);/g, (_, decimal: string) => {
    const codePoint = Number(decimal);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
  }).replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
}

function isTextModel(value: string) {
  return !/(?:^|[\s/_-])(?:audio|image|video|speech|vision|realtime|transcribe|transcription|tts|whisper|dall[\s-]?e|sora|non[\s_-]*reasoning)(?:$|[\s/_-])/i.test(value);
}

function isStandardClientModelSlug(slug: string, name = "") {
  return /^(?:claude|gpt|gemini)-/i.test(slug) && !/(?:^|[-_:\s])(?:batch|latest|pro|free|nitro|online|extended|exacto|preview|codex)(?:$|[-_:\s])/i.test(`${slug} ${name}`);
}

function modelsForRanking() {
  if (!modelCatalog?.models.length) return [...benchmarkModels, ...historicalModels];
  const benchmarkBySlug = new Map(benchmarkModels.map((model) => [model.id.toLowerCase(), model]));
  const current = modelCatalog.models.map((model) => {
    const slug = model.id.toLowerCase().split("/")[1] ?? model.id.toLowerCase();
    const benchmark = benchmarkBySlug.get(slug);
    return benchmark ? { ...model, ...benchmark, id: model.id, name: benchmark.name } : model;
  });
  return [...current, ...historicalModels];
}

function modelCostEfficiency(model: CatalogModel) {
  return model.intelligenceIndex != null && model.taskCostUsd != null && model.taskCostUsd > 0
    ? model.intelligenceIndex / model.taskCostUsd
    : null;
}

function defaultModelSortDirection(key: ModelSortKey): ModelSortDirection {
  return key === "name" || key === "provider" ? "asc" : "desc";
}

function sortModelsForRanking(models: CatalogModel[]) {
  const direction = modelSortDirection === "asc" ? 1 : -1;
  const numericValue = (model: CatalogModel) => {
    if (modelSortKey === "intelligence") return model.intelligenceIndex;
    if (modelSortKey === "cost") return model.taskCostUsd;
    if (modelSortKey === "efficiency") return modelCostEfficiency(model);
    return model.contextLength;
  };
  return models.sort((a, b) => {
    let comparison = 0;
    if (modelSortKey === "name" || modelSortKey === "provider") {
      const first = modelSortKey === "name" ? a.name : a.provider;
      const second = modelSortKey === "name" ? b.name : b.provider;
      comparison = first.localeCompare(second, "en", { numeric: true, sensitivity: "base" });
    } else {
      const first = numericValue(a);
      const second = numericValue(b);
      if (first == null) return second == null ? a.name.localeCompare(b.name, "en") : 1;
      if (second == null) return -1;
      comparison = first - second;
    }
    return comparison * direction || a.name.localeCompare(b.name, "en", { numeric: true }) || a.id.localeCompare(b.id, "en");
  });
}

function setModelSort(key: ModelSortKey, direction: ModelSortDirection, focusSelector: string) {
  modelSortKey = key;
  modelSortDirection = direction;
  saveFilterPreferences();
  render();
  root.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
}

function modelsForSelectedProvider() {
  const providerModels = benchmarkModels.filter((model) => selectedModelProvider === "all" || model.provider === selectedModelProvider);
  return modelSeriesForChart(providerModels).flat();
}

function modelsSelectedForChart() {
  return modelsForSelectedProvider().filter(isModelSelected);
}

function isModelSelected(model: CatalogModel) {
  return !excludedChartModelIds.has(model.id.toLowerCase());
}

function setModelSelected(model: CatalogModel, selected: boolean) {
  const id = model.id.toLowerCase();
  if (selected) excludedChartModelIds.delete(id);
  else excludedChartModelIds.add(id);
}

function modelHasScatterData(model: CatalogModel) {
  return model.taskCostUsd != null && model.taskCostUsd > 0 && model.intelligenceIndex != null;
}

function modelFamilyId(id: string) {
  return id.toLowerCase().replace(/-(?:xhigh|high|medium|low)$/, "");
}

function modelSeriesForChart(models: CatalogModel[]) {
  const variants = new Map<string, CatalogModel[]>();
  models.filter(modelHasScatterData).forEach((model) => {
    const family = modelFamilyId(model.id);
    variants.set(family, [...(variants.get(family) ?? []), model]);
  });
  return [...variants.values()].filter((family) => family.length > 1);
}

function renderPriceScatter(models: CatalogModel[], width: number) {
  const series = modelSeriesForChart(models);
  const chartable = series.flat();
  if (!chartable.length) {
    const message = modelDataState === "loading"
      ? "正在载入 Claude、GPT 与 Gemini 评测数据…"
      : modelDataState === "unavailable" ? "暂时无法读取评测数据" : !benchmarkModels.length ? "暂无可绘制的评测数据" : models.length ? "所选模型暂无完整评测数据。" : "请在上方选择要显示的模型。";
    return `<div class="model-chart-empty">${message}</div>`;
  }

  const compact = width < 560;
  const height = compact ? 296 : 320;
  const pad = { top: 24, right: 24, bottom: compact ? 80 : 52, left: width <= 420 ? 58 : 68 };
  const costs = chartable.map((model) => model.taskCostUsd!);
  const minCost = Math.min(...costs);
  const maxCost = Math.max(...costs);
  const costLogRange = Math.log10(maxCost) - Math.log10(minCost);
  const costPadding = Math.max(costLogRange * 0.06, 0.15);
  const xLogMin = Math.log10(minCost) - costPadding;
  const xLogMax = Math.log10(maxCost) + costPadding;
  const intelligenceValues = chartable.map((model) => model.intelligenceIndex!);
  const minIntelligence = Math.min(...intelligenceValues);
  const maxIntelligence = Math.max(...intelligenceValues);
  const intelligencePadding = Math.max((maxIntelligence - minIntelligence) * 0.08, 1);
  const yMin = Math.floor(minIntelligence - intelligencePadding);
  const yMax = Math.ceil(maxIntelligence + intelligencePadding);
  const x = (value: number) => pad.left + ((Math.log10(value) - xLogMin) / (xLogMax - xLogMin)) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + ((yMax - value) / (yMax - yMin)) * (height - pad.top - pad.bottom);
  const yTicks = Array.from({ length: 5 }, (_, index) => yMin + ((yMax - yMin) * index) / 4);
  const yTickDecimals = yMax - yMin < 8 ? 1 : 0;
  const xTickMultipliers = width <= 420 || xLogMax - xLogMin > 3 ? [1] : [1, 2, 5];
  const xTickLogs: number[] = [];
  for (let exponent = Math.floor(xLogMin); exponent <= Math.ceil(xLogMax); exponent++) {
    for (const multiplier of xTickMultipliers) {
      const logValue = exponent + Math.log10(multiplier);
      if (logValue >= xLogMin && logValue <= xLogMax) xTickLogs.push(logValue);
    }
  }
  if (xTickLogs.length < 2) {
    xTickLogs.unshift(xLogMin);
    xTickLogs.push(xLogMax);
  }
  const grid = `${yTicks.map((intelligence) => {
    return `<line x1="${pad.left}" y1="${y(intelligence)}" x2="${width - pad.right}" y2="${y(intelligence)}" class="model-grid"/><text x="${pad.left - 9}" y="${y(intelligence) + 4}" text-anchor="end" class="model-axis">${intelligence.toFixed(yTickDecimals)}</text>`;
  }).join("")}${xTickLogs.map((logValue) => {
    const cost = 10 ** logValue;
    return `<line x1="${x(cost)}" y1="${pad.top}" x2="${x(cost)}" y2="${height - pad.bottom}" class="model-grid model-grid-vertical"/><text x="${x(cost)}" y="${height - (compact ? 46 : 17)}" text-anchor="middle" class="model-axis">${formatMoney(cost)}</text>`;
  }).join("")}`;

  const seriesLines = series.map((family) => {
    const ordered = [...family].sort((a, b) => (a.taskCostUsd ?? 0) - (b.taskCostUsd ?? 0));
    const points = ordered.map((model) => `${x(model.taskCostUsd ?? 0)},${y(model.intelligenceIndex ?? 0)}`).join(" ");
    return `<polyline points="${points}" class="model-series-line ${family[0].provider.toLowerCase()}" data-model-family="${escapeHtml(modelFamilyId(family[0].id))}" aria-hidden="true"/>`;
  }).join("");
  const dots = chartable.map((model) => `<circle cx="${x(model.taskCostUsd ?? 0)}" cy="${y(model.intelligenceIndex ?? 0)}" r="5.5" class="model-dot ${model.provider.toLowerCase()}" tabindex="0" aria-describedby="model-chart-tooltip" aria-label="${escapeHtml(model.name)}，每任务成本 ${formatMoney(model.taskCostUsd)}，能力指数 ${model.intelligenceIndex?.toFixed(1)}，性价比 ${modelCostEfficiency(model)?.toFixed(1)}" data-model-id="${escapeHtml(model.id)}" data-model-family="${escapeHtml(modelFamilyId(model.id))}"/>`).join("");
  const yAxisLabelX = width <= 420 ? 12 : 16;
  return `<svg class="model-scatter" viewBox="0 0 ${width} ${height}" role="img" aria-label="Claude、GPT 与 Gemini 模型性价比图。横轴为每任务成本对数刻度，纵轴按当前系列的 Intelligence Index 数据范围显示；仅显示至少两个有效模型的系列。悬停、点按或聚焦圆点可突出同系列。">${grid}${seriesLines}${dots}<text x="${(pad.left + width - pad.right) / 2}" y="${height - (compact ? 7 : 1)}" text-anchor="middle" class="model-axis-title">每任务成本（美元，对数刻度）</text><text transform="translate(${yAxisLabelX} ${(height - pad.bottom + pad.top) / 2}) rotate(-90)" text-anchor="middle" class="model-axis-title">Intelligence Index（越高越好）</text></svg><div class="model-chart-tooltip" id="model-chart-tooltip" role="tooltip" hidden></div>`;
}

function bindModelChartInteractions() {
  const card = root.querySelector<HTMLElement>(".model-chart-card");
  const tooltip = card?.querySelector<HTMLElement>(".model-chart-tooltip");
  if (!card || !tooltip) return;
  const modelsById = new Map(benchmarkModels.map((model) => [model.id, model]));
  const familyElements = card.querySelectorAll<SVGElement>("[data-model-family]");
  const highlightFamily = (family?: string) => {
    familyElements.forEach((element) => {
      const active = family === element.dataset.modelFamily;
      element.classList.toggle("is-highlighted", active);
      element.classList.toggle("is-dimmed", family !== undefined && !active);
    });
  };
  const hideTooltip = () => {
    tooltip.hidden = true;
    highlightFamily();
  };
  const showTooltip = (dot: SVGCircleElement) => {
    const model = modelsById.get(dot.dataset.modelId ?? "");
    if (!model) return;
    tooltip.innerHTML = `<strong class="model-tooltip-title">${escapeHtml(model.name)}</strong><span class="model-tooltip-meta">${providerLabel(model.provider)} · ${escapeHtml(model.id)} · ${model.effort ?? "默认推理档"}</span><span class="model-tooltip-row"><span>每任务成本</span><strong>${formatMoney(model.taskCostUsd)}</strong></span><span class="model-tooltip-row"><span>Intelligence Index</span><strong>${model.intelligenceIndex?.toFixed(1) ?? "—"}</strong></span><span class="model-tooltip-row"><span>性价比指数</span><strong>${modelCostEfficiency(model)?.toFixed(2) ?? "—"}</strong></span><span class="model-tooltip-meta">${model.indexEstimated ? "能力指数为估算值" : "能力指数为评测值"}</span>`;
    highlightFamily(dot.dataset.modelFamily);
    tooltip.hidden = false;
    const cardRect = card.getBoundingClientRect();
    const dotRect = dot.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const centerX = dotRect.left + dotRect.width / 2 - cardRect.left;
    const left = Math.max(tooltipRect.width / 2 + 8, Math.min(centerX, cardRect.width - tooltipRect.width / 2 - 8));
    const dotTop = dotRect.top - cardRect.top;
    const placeBelow = dotTop < tooltipRect.height + 16;
    tooltip.classList.toggle("below", placeBelow);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${placeBelow ? dotTop + 15 : dotTop - 12}px`;
  };
  card.querySelectorAll<SVGCircleElement>(".model-dot").forEach((dot) => {
    dot.addEventListener("pointerenter", () => showTooltip(dot));
    dot.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse") dot.focus({ preventScroll: true });
      showTooltip(dot);
    });
    dot.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse" && !dot.matches(":focus-visible")) hideTooltip();
    });
    dot.addEventListener("focus", () => showTooltip(dot));
    dot.addEventListener("blur", hideTooltip);
    dot.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hideTooltip();
    });
  });
}

function searchedChartModels(models: CatalogModel[]) {
  const query = modelSearchQuery.trim().toLowerCase();
  return models.filter((model) => !query || `${model.name} ${model.id}`.toLowerCase().includes(query));
}

function renderModelChooserOptions(models: CatalogModel[]) {
  const filtered = searchedChartModels(models);
  if (!filtered.length) return `<p class="model-choice-empty">没有找到匹配的模型。</p>`;
  const families = new Map<string, CatalogModel[]>();
  filtered.forEach((model) => {
    const family = modelFamilyId(model.id);
    families.set(family, [...(families.get(family) ?? []), model]);
  });
  return [...families.entries()].map(([family, items]) => {
    const name = items[0].name.replace(/\s*\([^()]*\)\s*$/, "");
    const selected = items.filter(isModelSelected).length;
    const choices = items.map((model) => `<label class="model-choice"><input type="checkbox" data-model-choice="${escapeHtml(model.id)}" ${isModelSelected(model) ? "checked" : ""}><span>${escapeHtml(model.name)}</span></label>`).join("");
    return `<div class="model-choice-family"><label class="model-family-heading"><input type="checkbox" data-model-family-choice="${escapeHtml(family)}" ${selected === items.length ? "checked" : ""}><span>${escapeHtml(name)}</span><small>${selected} / ${items.length}</small></label><div class="model-family-choices">${choices}</div></div>`;
  }).join("");
}

function updateModelChartSelectionCount() {
  const scope = modelsForSelectedProvider();
  const selected = scope.filter(isModelSelected);
  const selectedCount = selected.length;
  const plottedCount = modelSeriesForChart(selected).flat().length;
  const count = root.querySelector<HTMLElement>("#model-selector-count");
  const note = root.querySelector<HTMLElement>("#model-chart-selection-note");
  if (count) count.textContent = `${selectedCount} / ${scope.length} 已选`;
  if (note) note.textContent = `已选 ${selectedCount} 个系列模型 · 图中 ${plottedCount} 个`;
}

function refreshModelChart() {
  const plot = root.querySelector<HTMLElement>(".model-plot");
  if (!plot?.clientWidth) return;
  plot.innerHTML = renderPriceScatter(modelsSelectedForChart(), plot.clientWidth);
  bindModelChartInteractions();
  updateModelChartSelectionCount();
}

function bindModelDirectoryControls(scope: CatalogModel[]) {
  root.querySelector<HTMLDetailsElement>("#model-selector")?.addEventListener("toggle", (event) => {
    modelSelectorOpen = (event.currentTarget as HTMLDetailsElement).open;
  });
  const search = root.querySelector<HTMLInputElement>("#model-selector-search");
  const optionList = root.querySelector<HTMLElement>("#model-choice-options");
  search?.addEventListener("input", () => {
    modelSearchQuery = search.value;
    saveFilterPreferences();
    if (optionList) {
      optionList.innerHTML = renderModelChooserOptions(scope);
      bindModelChoiceInputs();
    }
  });
  bindModelChoiceInputs();
  root.querySelectorAll<HTMLButtonElement>("[data-model-selection]").forEach((button) => button.addEventListener("click", () => {
    const includeAll = button.dataset.modelSelection === "all";
    searchedChartModels(scope).forEach((model) => {
      setModelSelected(model, includeAll);
    });
    saveFilterPreferences();
    root.querySelectorAll<HTMLInputElement>("[data-model-choice]").forEach((input) => {
      const model = scope.find((item) => item.id.toLowerCase() === input.dataset.modelChoice!.toLowerCase());
      if (model) input.checked = isModelSelected(model);
    });
    if (optionList) {
      optionList.innerHTML = renderModelChooserOptions(scope);
      bindModelChoiceInputs();
    }
    refreshModelChart();
  }));
}

function bindModelChoiceInputs() {
  const scope = searchedChartModels(modelsForSelectedProvider());
  const updateFamilyChoices = () => {
    root.querySelectorAll<HTMLInputElement>("[data-model-family-choice]").forEach((input) => {
      const models = scope.filter((model) => modelFamilyId(model.id) === input.dataset.modelFamilyChoice);
      const selected = models.filter(isModelSelected).length;
      input.checked = selected === models.length;
      input.indeterminate = selected > 0 && selected < models.length;
      const count = input.closest(".model-family-heading")?.querySelector("small");
      if (count) count.textContent = `${selected} / ${models.length}`;
    });
  };
  root.querySelectorAll<HTMLInputElement>("[data-model-family-choice]").forEach((input) => {
    input.addEventListener("change", () => {
      scope.filter((model) => modelFamilyId(model.id) === input.dataset.modelFamilyChoice)
        .forEach((model) => setModelSelected(model, input.checked));
      root.querySelectorAll<HTMLInputElement>("[data-model-choice]").forEach((choice) => {
        const model = scope.find((item) => item.id === choice.dataset.modelChoice);
        if (model) choice.checked = isModelSelected(model);
      });
      updateFamilyChoices();
      saveFilterPreferences();
      refreshModelChart();
    });
  });
  root.querySelectorAll<HTMLInputElement>("[data-model-choice]").forEach((input) => input.addEventListener("change", () => {
    const id = input.dataset.modelChoice?.toLowerCase();
    if (!id) return;
    const model = modelsForSelectedProvider().find((item) => item.id.toLowerCase() === id);
    if (!model) return;
    setModelSelected(model, input.checked);
    updateFamilyChoices();
    saveFilterPreferences();
    refreshModelChart();
  }));
  updateFamilyChoices();
}

function renderModelPage() {
  const allModels = modelsForRanking();
  const scope = modelsForSelectedProvider();
  const selected = scope.filter(isModelSelected);
  const listed = sortModelsForRanking(allModels.filter((model) =>
    (rankingProvider === "all" || model.provider === rankingProvider) &&
    (!rankingQuery.trim() || `${model.name} ${model.id}`.toLowerCase().includes(rankingQuery.trim().toLowerCase())) &&
    (modelMinIntelligence == null || (model.intelligenceIndex != null && model.intelligenceIndex > modelMinIntelligence))));
  const sortColumns: { key: ModelSortKey; label: string; header: string }[] = [
    { key: "name", label: "模型 / 推理档", header: "模型 / 推理档" },
    { key: "provider", label: "公司", header: "公司" },
    { key: "intelligence", label: "Intelligence Index", header: "Intelligence<br>Index" },
    { key: "cost", label: "每任务成本", header: "每任务成本" },
    { key: "efficiency", label: "性价比指数", header: "性价比指数" },
    { key: "context", label: "上下文 token", header: "上下文<br>token" },
  ];
  const sortHeaders = sortColumns.map(({ key, label, header }) => {
    const active = modelSortKey === key;
    const nextDirection = active && modelSortDirection === "asc" ? "降序" : active ? "升序" : defaultModelSortDirection(key) === "asc" ? "升序" : "降序";
    return `<th scope="col" ${active ? `aria-sort="${modelSortDirection === "asc" ? "ascending" : "descending"}"` : ""}><button type="button" class="model-sort-button ${active ? "active" : ""}" data-model-sort="${key}" aria-label="按${label}${nextDirection}排序"><span>${header}</span><span class="model-sort-indicator" aria-hidden="true">${active ? modelSortDirection === "asc" ? "↑" : "↓" : "↕"}</span></button></th>`;
  }).join("");
  const mobileSortOptions = sortColumns.map(({ key, label }) => `<option value="${key}" ${modelSortKey === key ? "selected" : ""}>${label}</option>`).join("");
  const providers = Object.entries(modelProviders);
  const filters = [{ id: "all", label: "全部", accessible: "全部公司" },
    ...providers.map(([id, label]) => ({ id, label, accessible: `${label}（${id}）` }))]
    .map(({ id, label, accessible }) => `<button type="button" class="model-filter ${selectedModelProvider === id ? "selected" : ""}" data-provider="${id}" aria-label="${accessible}" aria-pressed="${selectedModelProvider === id}">${label}</button>`).join("");
  const tableRows = listed.map((model, index) => `<tr><td><span class="rank-number">${index + 1}</span><strong class="model-name">${escapeHtml(model.name)}</strong><small>${escapeHtml(model.id)} · ${model.intelligenceIndex == null ? "暂无评测" : model.effort ?? "默认推理档"}</small></td><td><span class="provider-badge ${model.provider.toLowerCase()}">${providerLabel(model.provider)}</span></td><td>${model.intelligenceIndex?.toFixed(1) ?? "—"}</td><td>${formatMoney(model.taskCostUsd)}</td><td class="efficiency-value">${modelCostEfficiency(model)?.toFixed(2) ?? "—"}</td><td>${formatTokens(model.contextLength)}</td></tr>`).join("");
  const mobileCards = listed.map((model, index) => `<article class="model-mobile-card"><div class="model-mobile-heading"><span class="rank-number">${index + 1}</span><div><strong>${escapeHtml(model.name)}</strong><small>${escapeHtml(model.id)} · ${model.intelligenceIndex == null ? "暂无评测" : model.effort ?? "默认推理档"}</small></div><span class="provider-badge ${model.provider.toLowerCase()}">${providerLabel(model.provider)}</span></div><div class="model-mobile-stats"><div><span>性价比指数</span><strong class="efficiency-value">${modelCostEfficiency(model)?.toFixed(2) ?? "—"}</strong></div><div><span>每任务成本</span><strong>${formatMoney(model.taskCostUsd)}</strong></div><div><span>Intelligence Index</span><strong>${model.intelligenceIndex?.toFixed(1) ?? "—"}</strong></div><div><span>上下文</span><strong>${formatTokens(model.contextLength)}</strong></div></div></article>`).join("");
  const catalogStatus = modelCatalog
    ? `目录最近成功同步于 ${formatDate(modelCatalog.retrievedAt)} · 匹配 ${modelCatalog.models.length} 个 Claude / GPT / Gemini 文本模型`
    : modelDataState === "ready" ? "D1 中尚无在线目录快照；点击更新开始首次同步" : "尚未读取在线目录快照";
  const modelDatabaseStatus = modelDataState === "loading"
    ? "正在从 Cloudflare D1 读取 Claude、GPT 与 Gemini 文本模型目录…"
    : modelDataState === "ready"
      ? "Cloudflare D1 已连接，在线目录及历史快照已载入"
      : modelDataState === "unavailable"
        ? "Cloudflare D1 暂不可用，当前无法读取在线模型目录"
        : "模型目录保存在 Cloudflare D1；打开模型页后自动读取";
  let diffContent = "";
  if (modelCatalogDiff?.firstSync) {
    diffContent = `<div class="model-diff-note">首次同步已建立 Claude、GPT 与 Gemini 文本模型目录起点；后续更新会比较新增、目录未返回及名称、价格、上下文变化。</div>`;
  } else if (modelCatalogDiff) {
    const { added, removed, changed } = modelCatalogDiff;
    const changes = [
      ...added.map((model) => `<li><span class="diff-tag added">新增</span><strong>${escapeHtml(model.name)}</strong><small>${escapeHtml(model.id)} · ${providerLabel(model.provider)}</small></li>`),
      ...removed.map((model) => `<li><span class="diff-tag removed">目录未返回</span><strong>${escapeHtml(model.name)}</strong><small>${escapeHtml(model.id)} · ${providerLabel(model.provider)}</small></li>`),
      ...changed.map((item) => `<li><span class="diff-tag changed">${escapeHtml(item.field)}变化</span><strong>${escapeHtml(item.model.name)}</strong><small>${escapeHtml(item.before)} → ${escapeHtml(item.after)}</small></li>`),
    ];
    diffContent = `${changes.length
      ? `<p class="model-diff-count">发现 ${added.length} 个新增、${removed.length} 个目录未返回、${changed.length} 项字段变化</p><ul class="model-diff-list">${changes.slice(0, 24).join("")}</ul>${changes.length > 24 ? `<p class="model-diff-note">另有 ${changes.length - 24} 项变化未展开。</p>` : ""}<p class="model-diff-note">“目录未返回”表示本次公开聚合目录未列出，不等同于官方下架。</p>`
      : `<div class="model-diff-note">与上次在线目录相比，模型名称、上下文长度和公开价格均未发现变化。</div>`}`;
  } else if (modelCatalog) {
    diffContent = `<div class="model-diff-note">已载入上次在线目录。点击更新后会与这份目录逐项比较。</div>`;
  }
  const currentProviderCount = scope.length;
  const selectedCount = selected.length;
  const plottedCount = modelSeriesForChart(selected).flat().length;
  const listedCount = listed.length;
  const intelligenceFilter = `<form class="model-intelligence-filter" id="model-intelligence-filter"><div class="ranking-filter-field"><span id="ranking-provider-label">公司</span><div class="ranking-select-wrap"><input type="hidden" id="ranking-provider" value="${rankingProvider}"><button type="button" class="ranking-provider-trigger" id="ranking-provider-trigger" aria-labelledby="ranking-provider-label ranking-provider-value" aria-haspopup="listbox" aria-expanded="false" aria-controls="ranking-provider-options"><span id="ranking-provider-value">${rankingProvider === "all" ? "全部" : modelProviders[rankingProvider]}</span><span class="ranking-provider-chevron" aria-hidden="true">⌄</span></button><div class="ranking-provider-options" id="ranking-provider-options" role="listbox" aria-labelledby="ranking-provider-label" hidden>${[{id: "all", label: "全部"}, ...providers.map(([id, label]) => ({id, label}))].map(({id, label}) => `<button type="button" role="option" data-ranking-provider="${id}" aria-selected="${rankingProvider === id}"><span>${label}</span><span class="ranking-provider-check" aria-hidden="true">✓</span></button>`).join("")}</div></div></div><label class="ranking-filter-field ranking-name-field" for="ranking-query"><span>模型</span><input type="search" id="ranking-query" placeholder="输入名称或 ID" maxlength="120" value="${escapeHtml(rankingQuery)}"></label><label class="ranking-filter-field ranking-index-field" for="model-min-intelligence"><span>能力指数大于</span><input type="number" id="model-min-intelligence" min="0" step="any" inputmode="decimal" placeholder="不限" value="${modelMinIntelligence ?? ""}"></label><div class="ranking-filter-actions"><button type="submit">应用</button><button type="button" id="reset-model-intelligence">重置</button></div></form>`;

  return `<section class="model-page-content">
    <header class="page-intro"><div><h1>Claude、GPT 与 Gemini 模型</h1><p>对比评测能力、每任务成本和性价比</p></div>
      <div class="page-meta"><a href="https://artificialanalysis.ai/zh/leaderboards/models" target="_blank" rel="noreferrer">评测来源 · Artificial Analysis ↗</a><strong>${benchmarkRetrievedAt ? escapeHtml(benchmarkRetrievedAt) : modelDataState === "unavailable" ? "评测数据暂不可用" : modelDataState === "ready" ? "暂无评测基准" : "正在读取评测基准"}</strong></div></header>
    <div class="provider-bar"><strong>图表公司</strong><div class="model-filters" role="group" aria-label="按公司筛选图表">${filters}</div></div>
    <section class="model-panel panel scatter-panel"><div class="section-heading"><div><h2>能力与任务成本</h2><p class="section-note">越靠左上，模型能力越高、每任务成本越低。</p></div><details class="model-selector" id="model-selector" ${modelSelectorOpen ? "open" : ""}><summary><span>选择图表模型</span><span id="model-selector-count">${selectedCount} / ${currentProviderCount} 已选</span></summary><div class="model-selector-body"><label class="model-search"><span>搜索模型名称或 ID</span><input type="search" id="model-selector-search" value="${escapeHtml(modelSearchQuery)}" placeholder="输入关键词筛选" autocomplete="off"></label><div class="model-selection-actions"><button type="button" data-model-selection="all">全选</button><button type="button" data-model-selection="none">清空</button></div><div class="model-choice-options" id="model-choice-options">${renderModelChooserOptions(scope)}</div></div></details></div>
      <div class="plot-meta"><div class="model-legend">${providers.map(([id, label]) => `<span><i class="${id.toLowerCase()}"></i>${label}</span>`).join("")}</div><span id="model-chart-selection-note">已选 ${selectedCount} 个系列模型 · 图中 ${plottedCount} 个</span></div>
      <div class="model-chart-card"><div class="model-plot"></div></div><p class="section-note">横轴为对数刻度，纵轴随当前数据范围变化。仅绘制至少有两个有效模型的系列。</p></section>
    <section class="model-panel model-ranking"><div class="section-heading model-ranking-heading"><div><h2>模型性价比排名</h2><p class="section-note">性价比指数 = 能力指数 ÷ 每任务成本（美元）</p><p class="model-list-count">显示 ${listedCount} 个（共 ${allModels.length} 个文本模型）</p></div></div>${intelligenceFilter}<div class="model-table-wrap"><table class="model-table"><thead><tr>${sortHeaders}</tr></thead><tbody>${tableRows || ("<tr><td colspan=\"6\" class=\"model-table-empty\">" + (modelDataState === "loading" ? "正在读取模型目录…" : "当前筛选下没有模型") + "</td></tr>")}</tbody></table></div><div class="model-mobile-sort"><label for="model-sort-field">排序</label><span class="model-sort-select-wrap"><select id="model-sort-field">${mobileSortOptions}</select></span><button type="button" id="model-sort-direction" aria-label="切换排序方向，当前${modelSortDirection === "asc" ? "升序" : "降序"}">${modelSortDirection === "asc" ? "升序 ↑" : "降序 ↓"}</button></div><div class="model-mobile-list">${mobileCards || ("<p class=\"model-table-empty\">" + (modelDataState === "loading" ? "正在读取模型目录…" : "当前筛选下没有模型") + "</p>")}</div><p class="model-footnote">评测能力指数与每任务成本来自 Artificial Analysis。性价比指数为本页计算值；缺少当前排序指标的模型排在末尾，尚无评测的文本模型仍会列出。</p></section>
    <section class="model-panel model-update-panel"><div class="section-heading model-update-heading"><div><h2>在线模型目录更新</h2></div><button type="button" class="model-update-button" id="update-model-catalog" ${modelCatalogLoading || modelDataState === "loading" ? "disabled" : ""}>${modelDataState === "loading" ? `<span class="button-spinner"></span>正在读取` : modelCatalogLoading ? `<span class="button-spinner"></span>正在更新` : "↻ 更新目录"}</button></div><p class="catalog-status"><span class="status-signal ${modelDataState === "ready" ? "ok" : "pending"}"></span>${escapeHtml(modelDatabaseStatus)}</p><p class="catalog-status"><span class="status-signal ${modelCatalog ? "ok" : "pending"}"></span>${escapeHtml(catalogStatus)}</p><p class="catalog-disclaimer">统一数据源：Artificial Analysis 公开模型排行榜，提供模型目录、能力指数、价格、上下文、每任务成本和输出速度；仅保留 Anthropic Claude、OpenAI GPT 与 Google Gemini 的标准文本模型，过滤多模态专用、路由和预览变体。</p>${modelCatalogError ? `<div class="data-error model-error" role="alert">${escapeHtml(modelCatalogError.replace(/[。.!?]+$/, ""))}${modelDataState === "ready" ? "。上次成功目录已保留。" : "。在线目录历史当前无法读取。"}</div>` : ""}${modelCatalogDiff ? `<div class="model-diff">${diffContent}</div>` : ""}<p class="model-storage-note">筛选后的在线文本模型、公开价格、上下文信息和同步快照均保存在 Cloudflare D1；更新失败不会覆盖已保存的数据。</p></section>
  </section>`;
}

function newestPrice(field: keyof Pick<Event, "price_92" | "price_95" | "price_0">) {
  return fuelData.events.find((event) => event[field] != null)?.[field] ?? null;
}

function changeFor(field: "price_92" | "price_95" | "price_0") {
  const events = fuelData.events.filter((event) => event[field] != null && !event.is_no_change);
  const latest = events[0]?.[field];
  const previous = events[1]?.[field];
  return latest == null || previous == null ? null : Number((latest - previous).toFixed(2));
}

function priceSparkline(field: FilterPreferences["fuel"]) {
  const prices = fuelData.events.flatMap((event) => event[field] == null ? [] : [event[field]]).slice(0, 12).reverse();
  if (prices.length < 2) return "";
  const low = Math.min(...prices);
  const range = Math.max(...prices) - low;
  const points = prices.map((price, i) => {
    const x = 2 + i * 92 / (prices.length - 1);
    const y = range ? 30 - (price - low) * 24 / range : 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `<svg class="sparkline" viewBox="0 0 96 36" role="img" aria-label="最近 ${prices.length} 条价格走势"><polyline points="${points.join(" ")}"/></svg>`;
}

function renderTrend(width: number) {
  const events = [...fuelData.events].filter((event) => event.announced_on.startsWith(selectedYear) && event[selectedFuel] != null).reverse();
  const { height, pad } = chartLayout(width);
  if (events.length === 0) return `<div class="chart-empty"><span class="chart-empty-icon">↗</span><p>${selectedYear} 年暂无可绘制的价格</p></div>`;
  const values = events.map((event) => Number(event[selectedFuel]));
  const highest = Math.max(...values);
  const lowest = Math.min(...values);
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const highestIndex = values.indexOf(highest);
  const lowestIndex = values.indexOf(lowest);
  const min = Math.floor((Math.min(...values) - 0.1) * 2) / 2;
  const max = Math.ceil((Math.max(...values) + 0.1) * 2) / 2;
  const range = Math.max(max - min, 0.5);
  const plotRight = width - pad.right;
  const baseline = height - pad.bottom;
  const x = (index: number) => pad.left + (events.length === 1 ? 0 : (index / (events.length - 1)) * (width - pad.left - pad.right));
  const y = (value: number) => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const points = events.map((event, index) => ({ event, x: x(index), y: y(Number(event[selectedFuel])) }));
  const linePath = points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${baseline} L ${points[0].x} ${baseline} Z`;
  const grid = Array.from({ length: 5 }, (_, index) => {
    const value = max - (range * index) / 4;
    const yy = y(value);
    return `<line x1="${pad.left}" y1="${yy}" x2="${plotRight}" y2="${yy}" class="grid-line"/><text x="${pad.left - 12}" y="${yy + 4}" text-anchor="end" class="axis-label">${value.toFixed(1)}</text>`;
  }).join("");
  const guideLine = (kind: "high" | "average" | "low", value: number) =>
    `<line x1="${pad.left}" y1="${y(value)}" x2="${plotRight}" y2="${y(value)}" class="chart-guide-line chart-guide-${kind}"/>`;
  const guides = `${guideLine("high", highest)}${guideLine("average", average)}${guideLine("low", lowest)}`;
  const labelCount = Math.min(events.length, width <= 420 ? 3 : 5);
  const labelIndices = Array.from({ length: labelCount }, (_, index) => labelCount === 1 ? 0 : Math.round((index * (events.length - 1)) / (labelCount - 1)));
  const dates = labelIndices.map((index, labelIndex) => `<text x="${points[index].x}" y="${height - 10}" text-anchor="${labelIndex === 0 ? "start" : labelIndex === labelCount - 1 ? "end" : "middle"}" class="axis-label">${formatShortDate(events[index].announced_on)}</text>`).join("");
  const markers = points.map((point, index) => {
    const isLatest = index === points.length - 1;
    const isHighest = index === highestIndex;
    const isLowest = index === lowestIndex;
    const classes = ["chart-point", isLatest && "chart-point-latest", isHighest && "chart-point-high", isLowest && "chart-point-low"].filter(Boolean).join(" ");
    const tags = [isHighest && "最高价", isLowest && "最低价"].filter(Boolean).join("、");
    return `<circle cx="${point.x}" cy="${point.y}" r="${isHighest || isLowest ? 5.5 : isLatest ? 5 : 3.5}" class="${classes}"><title>${point.event.announced_on} · ¥${formatPrice(point.event[selectedFuel])}${tags ? ` · ${tags}` : ""}</title></circle>`;
  }).join("");
  const legend = `<div class="chart-benchmarks" aria-label="${selectedYear} 年价格参考：最高价 ¥${formatPrice(highest)}，公告均价 ¥${formatPrice(average)}，最低价 ¥${formatPrice(lowest)}"><span class="benchmark-stat benchmark-high"><i></i><span>最高</span><strong>¥ ${formatPrice(highest)}</strong></span><span class="benchmark-stat benchmark-average"><i></i><span>均价</span><strong>¥ ${formatPrice(average)}</strong></span><span class="benchmark-stat benchmark-low"><i></i><span>最低</span><strong>¥ ${formatPrice(lowest)}</strong></span></div>`;
  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${selectedYear} 年${fuelNames[selectedFuel]}价格趋势，最高价 ¥${formatPrice(highest)}，最低价 ¥${formatPrice(lowest)}，公告均价 ¥${formatPrice(average)}" preserveAspectRatio="none"><defs><linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6f9a7b" stop-opacity=".25"/><stop offset="100%" stop-color="#6f9a7b" stop-opacity=".015"/></linearGradient></defs>${grid}<path d="${areaPath}" class="chart-area"/>${guides}<path d="${linePath}" class="chart-line"/>${markers}${dates}</svg>${legend}`;
}

function bindChartInteractions() {
  const svg = root.querySelector<SVGSVGElement>(".chart-svg");
  const chartWrap = root.querySelector<HTMLElement>(".chart-wrap");
  if (!svg || !chartWrap) return;
  const layout = chartLayout(svg.viewBox.baseVal.width);

  const events = [...fuelData.events].filter((event) => event.announced_on.startsWith(selectedYear) && event[selectedFuel] != null).reverse();
  const points = [...svg.querySelectorAll<SVGCircleElement>(".chart-point")];
  const tooltip = document.createElement("div");
  const dateLabel = document.createElement("span");
  const priceLabel = document.createElement("strong");
  const priceValue = document.createElement("span");
  tooltip.className = "chart-tooltip";
  tooltip.setAttribute("role", "status");
  tooltip.setAttribute("aria-live", "polite");
  tooltip.hidden = true;
  priceLabel.textContent = "¥ ";
  priceLabel.append(priceValue);
  tooltip.append(dateLabel, priceLabel);
  chartWrap.append(tooltip);

  const hoverLine = document.createElementNS("http://www.w3.org/2000/svg", "line");
  hoverLine.setAttribute("class", "chart-hover-line");
  hoverLine.setAttribute("y1", String(layout.pad.top));
  hoverLine.setAttribute("y2", String(layout.height - layout.pad.bottom));
  hoverLine.style.opacity = "0";
  svg.insertBefore(hoverLine, points[0] ?? null);
  const hoverPoint = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  hoverPoint.setAttribute("class", "chart-hover-point");
  hoverPoint.setAttribute("r", "6");
  hoverPoint.style.opacity = "0";
  svg.append(hoverPoint);
  let pinnedIndex: number | null = null;

  const showPoint = (index: number) => {
    const event = events[index];
    const point = points[index];
    if (!event || !point) return;
    const x = Number(point.getAttribute("cx"));
    const y = Number(point.getAttribute("cy"));
    hoverLine.setAttribute("x1", String(x));
    hoverLine.setAttribute("x2", String(x));
    hoverLine.style.opacity = "1";
    hoverPoint.setAttribute("cx", String(x));
    hoverPoint.setAttribute("cy", String(y));
    hoverPoint.style.opacity = "1";
    dateLabel.textContent = event.announced_on;
    priceValue.textContent = formatPrice(event[selectedFuel]);
    tooltip.hidden = false;

    const wrapBounds = chartWrap.getBoundingClientRect();
    const svgBounds = svg.getBoundingClientRect();
    const pointX = (x / layout.width) * svgBounds.width;
    const pointY = (y / layout.height) * svgBounds.height;
    const halfWidth = tooltip.offsetWidth / 2;
    const left = Math.max(halfWidth + 4, Math.min(wrapBounds.width - halfWidth - 4, pointX));
    const top = pointY < tooltip.offsetHeight + 12 ? pointY + 12 : pointY - tooltip.offsetHeight - 10;
    tooltip.style.left = left + "px";
    tooltip.style.top = Math.max(3, top) + "px";
    tooltip.setAttribute("aria-label", event.announced_on + "，" + fuelNames[selectedFuel] + " " + formatPrice(event[selectedFuel]) + " 元每升");
  };

  const hidePoint = () => {
    if (pinnedIndex !== null) return;
    tooltip.hidden = true;
    hoverLine.style.opacity = "0";
    hoverPoint.style.opacity = "0";
  };

  const nearestPoint = (clientX: number) => {
    const bounds = svg.getBoundingClientRect();
    const viewX = ((clientX - bounds.left) / bounds.width) * layout.width;
    const plotStart = layout.pad.left;
    const plotWidth = layout.width - plotStart - layout.pad.right;
    if (viewX < plotStart - 12 || viewX > plotStart + plotWidth + 12) return null;
    return Math.max(0, Math.min(events.length - 1, Math.round(((viewX - plotStart) / plotWidth) * (events.length - 1))));
  };

  points.forEach((point, index) => {
    point.setAttribute("tabindex", "0");
    point.setAttribute("aria-label", events[index].announced_on + "，" + fuelNames[selectedFuel] + " " + formatPrice(events[index][selectedFuel]) + " 元每升");
    point.addEventListener("focus", () => showPoint(index));
    point.addEventListener("blur", hidePoint);
  });
  svg.addEventListener("pointermove", (event) => {
    const index = nearestPoint(event.clientX);
    if (index !== null) showPoint(index);
  });
  svg.addEventListener("pointerleave", hidePoint);
  svg.addEventListener("click", (event) => {
    const index = nearestPoint(event.clientX);
    if (index === null) return;
    pinnedIndex = pinnedIndex === index ? null : index;
    if (pinnedIndex === null) hidePoint();
    else showPoint(index);
  });
}

const chartObserver = new ResizeObserver(([entry]) => {
  if (!entry || !entry.target.isConnected) return;
  const container = entry.target as HTMLElement;
  const width = container.clientWidth;
  if (!width || container.dataset.plotWidth === String(width)) return;
  container.dataset.plotWidth = String(width);
  if (container.classList.contains("model-plot")) {
    refreshModelChart();
  } else {
    container.innerHTML = renderTrend(width);
    bindChartInteractions();
  }
});

function render() {
  chartObserver.disconnect();
  const activeEvents = fuelData.events.filter((event) => !event.is_no_change);
  const latestEvent = activeEvents[0];
  const latestValues = [
    { code: "92", label: "号汽油", field: "price_92" as const, unit: "元 / 升", change: changeFor("price_92") },
    { code: "95", label: "号汽油", field: "price_95" as const, unit: "元 / 升", change: changeFor("price_95") },
    { code: "0", label: "号柴油", field: "price_0" as const, unit: "元 / 升", change: changeFor("price_0") },
  ];
  const recordEvents = fuelData.events.filter((event) => event.announced_on >= firstDate);
  const eventsByYear = new Map<string, Event[]>();
  recordEvents.forEach((event) => {
    const year = event.announced_on.slice(0, 4);
    const yearEvents = eventsByYear.get(year) ?? [];
    yearEvents.push(event);
    eventsByYear.set(year, yearEvents);
  });
  const priceFields = ["price_92", "price_95", "price_0"] as const;
  const fuelLabels: Record<(typeof priceFields)[number], string> = { price_92: "92 号", price_95: "95 号", price_0: "0 号柴油" };
  const history = [...eventsByYear.entries()].filter(([year]) => year === selectedYear).map(([year, events]) => {
    const classifiedEvents = events.map((event) => {
      const index = fuelData.events.indexOf(event);
      const previous = fuelData.events.slice(index + 1).find((item) => !item.is_no_change);
      const deltas: Record<(typeof priceFields)[number], number> | null = previous ? Object.fromEntries(priceFields.map((field) => [field, event[field] == null || previous[field] == null ? 0 : Number((Number(event[field]) - Number(previous[field])).toFixed(2))])) as Record<(typeof priceFields)[number], number> : null;
      const changedDeltas = deltas ? priceFields.map((field) => deltas[field]).filter((delta) => delta !== 0) : [];
      const movement = event.is_no_change ? "不作调整" : !previous || changedDeltas.length === 0 ? "价格记录" : changedDeltas.every((delta) => delta > 0) ? "上调" : changedDeltas.every((delta) => delta < 0) ? "下调" : "分品种调整";
      return { event, deltas, movement };
    });
    const increaseCount = classifiedEvents.filter(({ movement }) => movement === "上调").length;
    const decreaseCount = classifiedEvents.filter(({ movement }) => movement === "下调").length;
    const noChangeCount = classifiedEvents.filter(({ movement }) => movement === "不作调整").length;
    const splitCount = classifiedEvents.filter(({ movement }) => movement === "分品种调整").length;
    const recordCount = classifiedEvents.filter(({ movement }) => movement === "价格记录").length;
    const totals = Object.fromEntries(priceFields.map((field) => [field, { up: 0, down: 0 }])) as Record<(typeof priceFields)[number], { up: number; down: number }>;
    classifiedEvents.forEach(({ deltas, event }) => {
      if (event.is_no_change || !deltas) return;
      priceFields.forEach((field) => {
        const delta = deltas[field];
        if (delta > 0) totals[field].up += delta;
        if (delta < 0) totals[field].down += Math.abs(delta);
      });
    });
    const rows = classifiedEvents.map(({ event, movement }) => {
      const chipClass = event.is_no_change ? "quiet" : movement === "上调" ? "upward" : movement === "下调" ? "downward" : "active";
      return `<tr><td><span class="date-cell">${event.announced_on}</span>${event.effective_at ? `<span class="effective-cell">${escapeHtml(event.effective_at.slice(0, 16).replace("T", " "))} 生效</span>` : ""}</td><td><span class="event-chip ${chipClass}"><i></i>${movement}</span></td><td data-fuel-label="92 号汽油">${formatPrice(event.price_92)}</td><td data-fuel-label="95 号汽油">${formatPrice(event.price_95)}</td><td data-fuel-label="0 号柴油">${formatPrice(event.price_0)}</td><td><a class="source-link" href="${escapeHtml(event.source_url)}" target="_blank" rel="noreferrer" aria-label="查看 ${event.announced_on} 官方公告">↗</a></td></tr>`;
    }).join("");
    const summaryRows = (["up", "down"] as const).map((direction) => `<div class="history-summary-row ${direction}"><span>${direction === "up" ? "累计上调" : "累计下调"}</span>${priceFields.map((field) => `<strong><small>${fuelLabels[field]}</small>${direction === "up" ? "+" : "−"}${totals[field][direction].toFixed(2)}</strong>`).join("")}</div>`).join("");
    const summaryNote = [
      splitCount ? `另有 ${splitCount} 次分品种调整，对应油品涨跌计入累计` : "",
      recordCount ? `${recordCount} 条价格记录未归入涨跌或不作调整` : "",
      "按公告间价差累计，涨跌幅按油品分别统计",
    ].filter(Boolean).join("；");
    const summary = `<div class="history-summary" aria-label="${year} 年调价汇总"><div class="history-summary-counts"><div><span>上调</span><strong>${increaseCount} 次</strong></div><div><span>下调</span><strong>${decreaseCount} 次</strong></div><div><span>不作调整</span><strong>${noChangeCount} 次</strong></div></div><div class="history-summary-table"><div class="history-summary-row history-summary-head"><span>年度累计（元 / 升）</span>${priceFields.map((field) => `<span>${fuelLabels[field]}</span>`).join("")}</div>${summaryRows}</div><p class="history-summary-note">${summaryNote}</p></div>`;
    return `<section class="history-year"><div class="history-year-heading"><h3>${escapeHtml(year)} 年</h3><span>${events.length} 条调价记录</span></div>${summary}<div class="history-card"><div class="table-scroll"><table><thead><tr><th>公告日期 / 生效时间</th><th>事件</th><th>92 号汽油</th><th>95 号汽油</th><th>0 号柴油</th><th>来源</th></tr></thead><tbody>${rows}</tbody></table></div><div class="table-foot"><span><i class="record-dot"></i> 每条价格均可追溯至官方公告</span><span>${year} 年 · 按公告日期倒序</span></div></div></section>`;
  }).join("");
  const yearEvents = eventsByYear.get(selectedYear) ?? [];
  const yearPrice = yearEvents.find((event) => event[selectedFuel] != null)?.[selectedFuel] ?? null;
  const yearTabs = (label: string) => `<div class="year-tabs" role="group" aria-label="${label}">${availableYears.map((year) => `<button type="button" aria-pressed="${selectedYear === year}" class="year-tab ${selectedYear === year ? "selected" : ""}" data-year="${year}">${year} 年</button>`).join("")}</div>`;
  const lastUpdate = formatDate(fuelData.lastSuccessAt);
  const stateText = loadError ? "同步状态暂不可用" : fuelData.lastSuccessAt ? `最近同步 · ${lastUpdate}` : "等待首次同步";

  root.innerHTML = `
    <div class="shell">
      <header class="topbar"><a class="brand" href="#top" aria-label="知新 FreshScope 首页"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>FreshScope</span><small>知新</small></a>
        <nav class="app-nav" aria-label="应用页面"><button type="button" data-page="fuel" aria-pressed="${activePage === "fuel"}">浙江油价</button><button type="button" data-page="models" aria-pressed="${activePage === "models"}">模型观察</button></nav></header>
      <main id="top">
        <div class="app-view ${activePage === "fuel" ? "is-active" : ""}" id="fuel-view">
        <header class="page-intro"><div><h1>浙江成品油价格</h1><p><a href="https://fzggw.zj.gov.cn/col/col1632199/cpyjg/index.html" target="_blank" rel="noreferrer">浙江省发展和改革委员会 ↗</a> · 成品油零售限价</p></div>
          <div class="page-meta"><strong>${latestEvent ? `调价公告 · ${latestEvent.announced_on}` : "暂无调价公告"}</strong><span>${stateText}</span></div></header>
        ${loadError ? `<div class="data-error" role="status">${escapeHtml(loadError)}</div>` : ""}
        <section class="price-grid" aria-label="当前零售限价">${latestValues.map((item, index) => `<article class="price-card grade-${index}">
          <h2 class="grade-label"><span class="grade-icon">${item.code}</span>${item.label}</h2>
          <div class="quote"><strong>${formatPrice(newestPrice(item.field))}</strong><span>${item.unit}</span></div>
          <div class="quote-change"><span class="change-pill ${item.change == null || item.change === 0 ? "neutral" : item.change > 0 ? "up" : "down"}">${item.change == null ? "暂无对比" : item.change > 0 ? `↑ ${item.change.toFixed(2)}` : item.change < 0 ? `↓ ${Math.abs(item.change).toFixed(2)}` : "持平"}</span><small>较上次调价</small></div>
          ${priceSparkline(item.field)}</article>`).join("")}</section>
        <section class="trend-section panel"><div class="section-heading"><h2>价格走势</h2><div class="fuel-tabs" role="group" aria-label="选择油品">${Object.entries(fuelNames).map(([key, label]) => `<button type="button" aria-pressed="${selectedFuel === key}" class="fuel-tab ${selectedFuel === key ? "selected" : ""}" data-fuel="${key}">${label}</button>`).join("")}</div></div>
          <div class="trend-meta"><div><p class="section-note">${selectedYear} 年 · ${fuelNames[selectedFuel]}最新价</p><div class="trend-current-price">${formatPrice(yearPrice)}<span>元 / 升</span></div></div>
          ${yearTabs("选择走势和调价记录年份")}</div><div class="chart-wrap"></div>
          <div class="chart-legend"><span>${yearEvents.length ? `追踪区间 · ${formatShortDate(yearEvents[yearEvents.length - 1].announced_on)} — ${formatShortDate(yearEvents[0].announced_on)}` : `${selectedYear} 年暂无记录`}</span><span>${yearEvents.length} 条公告</span></div></section>
        <section class="history-section" id="history"><div class="section-heading history-heading"><div><h2>调价记录</h2></div><div class="history-controls"><a class="all-records" href="https://fzggw.zj.gov.cn/col/col1632199/cpyjg/index.html" target="_blank" rel="noreferrer">访问官方栏目 <span>↗</span></a></div></div><div class="history-years">${history || `<div class="history-empty"><span>${selectedYear} 年暂无价格记录</span><small>该年有新公告后会显示在这里</small></div>`}</div></section>
        </div>
        <div class="app-view ${activePage === "models" ? "is-active" : ""}" id="model-view">${renderModelPage()}</div>
      </main>
      <footer><span class="footer-brand">知新 <span>FreshScope</span></span><span class="footer-source-note">数据来源见各页面标注</span></footer>
    </div>`;

  const plot = root.querySelector<HTMLElement>(activePage === "models" ? ".model-plot" : ".chart-wrap");
  if (plot) chartObserver.observe(plot);
  root.querySelector<HTMLAnchorElement>(".brand")?.addEventListener("click", (event) => {
    event.preventDefault();
    root.querySelector<HTMLButtonElement>('[data-page="fuel"]')?.click();
  });
  root.querySelectorAll<HTMLButtonElement>(".app-nav button").forEach((button) => button.addEventListener("click", () => {
    activePage = button.dataset.page === "models" ? "models" : "fuel";
    window.history.replaceState(null, "", activePage === "models" ? "#models" : "#top");
    render();
    if (activePage === "models") void loadModelStore();
    root.querySelector<HTMLButtonElement>(`[data-page="${activePage}"]`)?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  root.querySelectorAll<HTMLButtonElement>(".fuel-tab").forEach((button) => button.addEventListener("click", () => {
    selectedFuel = button.dataset.fuel as typeof selectedFuel;
    saveFilterPreferences();
    render();
    root.querySelector<HTMLButtonElement>(`[data-fuel="${selectedFuel}"]`)?.focus({ preventScroll: true });
  }));
  root.querySelectorAll<HTMLButtonElement>(".year-tab").forEach((button) => button.addEventListener("click", () => {
    selectedYear = button.dataset.year ?? selectedYear;
    saveFilterPreferences();
    render();
    root.querySelector<HTMLButtonElement>(`[data-year="${selectedYear}"]`)?.focus({ preventScroll: true });
  }));
  root.querySelectorAll<HTMLButtonElement>(".model-filter").forEach((button) => button.addEventListener("click", () => {
    selectedModelProvider = button.dataset.provider as typeof selectedModelProvider;
    saveFilterPreferences();
    render();
    root.querySelector<HTMLButtonElement>(`[data-provider="${selectedModelProvider}"]`)?.focus({ preventScroll: true });
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-model-sort]").forEach((button) => button.addEventListener("click", () => {
    const key = button.dataset.modelSort as ModelSortKey;
    const direction = key === modelSortKey ? modelSortDirection === "asc" ? "desc" : "asc" : defaultModelSortDirection(key);
    setModelSort(key, direction, `[data-model-sort="${key}"]`);
  }));
  root.querySelector<HTMLSelectElement>("#model-sort-field")?.addEventListener("change", (event) => {
    const key = (event.currentTarget as HTMLSelectElement).value as ModelSortKey;
    setModelSort(key, defaultModelSortDirection(key), "#model-sort-field");
  });
  root.querySelector<HTMLButtonElement>("#model-sort-direction")?.addEventListener("click", () => {
    setModelSort(modelSortKey, modelSortDirection === "asc" ? "desc" : "asc", "#model-sort-direction");
  });
  bindModelDirectoryControls(modelsForSelectedProvider());
  const providerTrigger = root.querySelector<HTMLButtonElement>("#ranking-provider-trigger");
  const providerOptions = root.querySelector<HTMLElement>("#ranking-provider-options");
  const providerInput = root.querySelector<HTMLInputElement>("#ranking-provider");
  const providerValue = root.querySelector<HTMLElement>("#ranking-provider-value");
  const closeProviderOptions = () => {
    if (!providerOptions || !providerTrigger) return;
    providerOptions.hidden = true;
    providerTrigger.setAttribute("aria-expanded", "false");
  };
  providerTrigger?.addEventListener("click", () => {
    if (!providerOptions) return;
    const opening = providerOptions.hidden;
    providerOptions.hidden = !opening;
    providerTrigger.setAttribute("aria-expanded", String(opening));
    if (opening) providerOptions.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  });
  providerOptions?.querySelectorAll<HTMLButtonElement>("[data-ranking-provider]").forEach((option) => {
    option.addEventListener("click", () => {
      if (!providerInput || !providerValue) return;
      providerInput.value = option.dataset.rankingProvider ?? "all";
      providerValue.textContent = option.querySelector("span")?.textContent ?? "全部";
      providerOptions.querySelectorAll<HTMLButtonElement>("[data-ranking-provider]").forEach((item) => {
        item.setAttribute("aria-selected", String(item === option));
      });
      closeProviderOptions();
      providerTrigger?.focus();
    });
    option.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeProviderOptions();
        providerTrigger?.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const options = [...providerOptions.querySelectorAll<HTMLButtonElement>("[data-ranking-provider]")];
        const direction = event.key === "ArrowDown" ? 1 : -1;
        options[(options.indexOf(option) + direction + options.length) % options.length]?.focus();
      }
    });
  });
  providerTrigger?.closest(".ranking-select-wrap")?.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !providerTrigger.closest(".ranking-select-wrap")?.contains(next)) closeProviderOptions();
  });
  root.querySelector<HTMLFormElement>("#model-intelligence-filter")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = root.querySelector<HTMLInputElement>("#model-min-intelligence")!;
    if (!input.reportValidity()) return;
    const provider = root.querySelector<HTMLInputElement>("#ranking-provider")!.value;
    rankingProvider = Object.hasOwn(modelProviders, provider) ? provider as ModelProvider : "all";
    rankingQuery = root.querySelector<HTMLInputElement>("#ranking-query")!.value.slice(0, 120);
    modelMinIntelligence = input.value === "" ? null : input.valueAsNumber;
    saveFilterPreferences();
    render();
    root.querySelector<HTMLInputElement>("#model-min-intelligence")?.focus({ preventScroll: true });
  });
  root.querySelector<HTMLButtonElement>("#reset-model-intelligence")?.addEventListener("click", () => {
    rankingProvider = "all";
    rankingQuery = "";
    modelMinIntelligence = null;
    saveFilterPreferences();
    render();
  });
  root.querySelector<HTMLButtonElement>("#update-model-catalog")?.addEventListener("click", () => void updateModelCatalog());
}

function applyModelStore(result: ModelStore) {
  benchmarkRetrievedAt = result.baseline?.retrievedAt ?? null;
  benchmarkModels = (result.baseline?.models ?? []).filter((model) => model.reasoning !== false && isTextModel(`${model.slug} ${model.name}`)).map((model) => ({
    id: model.slug,
    name: model.name,
    provider: model.provider,
    createdAt: model.releaseDate,
    contextLength: model.contextWindowTokens,
    inputPriceUsdPerMillionTokens: model.inputPriceUsdPerMillionTokens,
    outputPriceUsdPerMillionTokens: model.outputPriceUsdPerMillionTokens,
    reasoning: model.reasoning,
    effort: model.effort,
    intelligenceIndex: model.intelligenceIndex,
    indexEstimated: model.indexEstimated,
    taskCostUsd: model.taskCostUsd,
    costEfficiency: model.intelligenceIndex != null && model.taskCostUsd != null && model.taskCostUsd > 0 ? model.intelligenceIndex / model.taskCostUsd : null,
    timePerTaskSeconds: model.timePerTaskSeconds,
    outputTokensPerSecond: model.outputTokensPerSecond,
  }));
  historicalModels = filterClientModels(result.historicalModels ?? [])
    .filter((model) => model.reasoning !== false);
  modelCatalog = result.currentCatalog ? { ...result.currentCatalog, models: filterClientModels(result.currentCatalog.models) } : null;
  modelCatalogDiff = modelCatalog ? compareModelCatalog(result.previousCatalog, modelCatalog) : null;
  modelDataState = "ready";
  modelCatalogError = null;
}
async function loadModelStore() {
  if (modelDataState === "ready") return;
  if (modelStorePromise) return modelStorePromise;
  modelDataState = "loading";
  modelCatalogError = null;
  render();
  modelStorePromise = (async () => {
    try {
      const response = await fetch("/api/models", { headers: { accept: "application/json" } });
      if (!response.ok) {
        const errorResult = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(errorResult?.error ?? `模型数据库请求失败（${response.status}）`);
      }
      const result = await response.json() as ModelStore;
      if (!result || !(result.currentCatalog == null || Array.isArray(result.currentCatalog.models))) {
        throw new Error("Cloudflare D1 返回的在线目录格式不正确");
      }
      if (!Array.isArray(result.baseline?.models)) throw new Error("Cloudflare D1 未返回 Artificial Analysis 评测基准");
      applyModelStore(result);
    } catch (error) {
      modelDataState = "unavailable";
      modelCatalogError = error instanceof Error ? error.message : "暂时无法读取 Cloudflare D1 中的模型数据";
    } finally {
      modelStorePromise = null;
      render();
    }
  })();
  return modelStorePromise;
}

async function updateModelCatalog() {
  modelCatalogLoading = true;
  modelCatalogError = null;
  render();
  try {
    const response = await fetch("/api/models", { method: "POST", headers: { accept: "application/json" } });
    if (!response.ok) {
      const errorResult = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(errorResult?.error ?? `目录请求失败（${response.status}）`);
    }
    const result = await response.json() as ModelStore;
    if (!result || !result.currentCatalog || !Array.isArray(result.currentCatalog.models)) throw new Error("在线模型目录格式不正确");
    applyModelStore(result);
  } catch (error) {
    modelCatalogError = error instanceof Error ? error.message : "在线目录暂时不可用";
  } finally {
    modelCatalogLoading = false;
    render();
  }
}

async function loadData() {
  try {
    const response = await fetch("/api/fuel", { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("请求失败");
    const result = await response.json() as FuelData;
    fuelData = { events: result.events, lastSuccessAt: result.lastSuccessAt };
    loadError = null;
  } catch {
    fuelData = { events: [], lastSuccessAt: null };
    loadError = "暂时无法连接价格服务，请检查网络后重试。";
  }
}

document.addEventListener("pointerdown", (event) => {
  const selector = root.querySelector<HTMLDetailsElement>("#model-selector");
  if (selector?.open && event.target instanceof Node && !selector.contains(event.target)) {
    selector.open = false;
    modelSelectorOpen = false;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const selector = root.querySelector<HTMLDetailsElement>("#model-selector");
  if (selector?.open) {
    selector.open = false;
    modelSelectorOpen = false;
    selector.querySelector<HTMLElement>("summary")?.focus();
  }
});

await Promise.all([loadData(), activePage === "models" ? loadModelStore() : Promise.resolve()]);
render();
