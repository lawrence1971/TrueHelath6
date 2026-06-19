const SHEET_ID = "1EMhLymQWMlwmm3r9N5l1ERNUw11ieqZV6hR0Mx11Xpo";
const DAILY_LOG_GID = "1968556473";
const DEFAULT_SOURCE = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${DAILY_LOG_GID}`;
const SOURCE_KEY = "healthTrackerCsvSource";
const STAGED_KEY = "healthTrackerStagedEntries";
const DEFAULT_MEALS = ["Breakfast", "Snack 1", "Lunch", "Snack 2", "Dinner", "Evening Snack"];

const METRICS = {
  bodyWeight: { label: "Body Weight", decimals: 1, suffix: " lb" },
  calories: { label: "Calories", decimals: 0, suffix: "" },
  protein: { label: "Protein", decimals: 0, suffix: "g" },
  carbs: { label: "Carbs", decimals: 0, suffix: "g" },
  fats: { label: "Fats", decimals: 0, suffix: "g" },
  steps: { label: "Steps", decimals: 0, suffix: "" },
};
const AVERAGE_METRICS = ["bodyWeight", "calories", "protein", "carbs", "fats", "steps"];

const els = {
  currentWeight: document.querySelector("#currentWeight"),
  lastUpdated: document.querySelector("#lastUpdated"),
  syncStatus: document.querySelector("#syncStatus"),
  todayCalories: document.querySelector("#todayCalories"),
  todayProtein: document.querySelector("#todayProtein"),
  todaySteps: document.querySelector("#todaySteps"),
  averagesTable: document.querySelector("#averagesTable"),
  entryList: document.querySelector("#entryList"),
  sheetUrl: document.querySelector("#sheetUrl"),
  refreshButton: document.querySelector("#refreshButton"),
  saveSourceButton: document.querySelector("#saveSourceButton"),
  installButton: document.querySelector("#installButton"),
  chart: document.querySelector("#trendChart"),
  tabButtons: document.querySelectorAll(".tab-button"),
  views: document.querySelectorAll(".app-view"),
  logForm: document.querySelector("#logForm"),
  todayButton: document.querySelector("#todayButton"),
  clearLogButton: document.querySelector("#clearLogButton"),
  copyRowButton: document.querySelector("#copyRowButton"),
  clearStagedButton: document.querySelector("#clearStagedButton"),
  csvOutput: document.querySelector("#csvOutput"),
  stagedList: document.querySelector("#stagedList"),
  logDate: document.querySelector("#logDate"),
  addMealButton: document.querySelector("#addMealButton"),
  mealList: document.querySelector("#mealList"),
  mealCaloriesTotal: document.querySelector("#mealCaloriesTotal"),
  mealProteinTotal: document.querySelector("#mealProteinTotal"),
  mealCarbsTotal: document.querySelector("#mealCarbsTotal"),
  mealFatsTotal: document.querySelector("#mealFatsTotal"),
};

let rows = [];
let sheetRows = [];
let stagedRows = [];
let mealRows = [];
let deferredPrompt;

function parseCsv(text) {
  const out = [];
  let cell = "";
  let row = [];
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) out.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim() !== "")) out.push(row);
  return out;
}

function toNumber(value) {
  const parsed = Number(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function rowFromValues(values) {
  const date = normalizeDate(values[0]);
  if (!date) return null;
  return {
    date: date.toISOString().slice(0, 10),
    bodyWeight: toNumber(values[1]),
    calories: toNumber(values[2]),
    protein: toNumber(values[3]),
    carbs: toNumber(values[4]),
    fats: toNumber(values[5]),
    workout: values[6] || "",
    steps: toNumber(values[7]),
    notes: values[9] || "",
  };
}

function rowsFromCsv(text) {
  const table = parseCsv(text);
  const headerIndex = table.findIndex((row) => row.map((cell) => cell.toLowerCase()).includes("date"));
  const dataRows = headerIndex >= 0 ? table.slice(headerIndex + 1) : table.slice(1);
  return dataRows.map(rowFromValues).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
}

function todayString() {
  const date = new Date();
  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return offsetDate.toISOString().slice(0, 10);
}

function loadStagedRows() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STAGED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((row) => row?.date) : [];
  } catch {
    return [];
  }
}

function saveStagedRows() {
  localStorage.setItem(STAGED_KEY, JSON.stringify(stagedRows));
}

function mergeRows() {
  const byDate = new Map();
  [...sheetRows, ...stagedRows].forEach((row) => {
    if (row?.date) byDate.set(row.date, row);
  });
  rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function createMeal(name = "Meal") {
  return {
    id: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    name,
    calories: null,
    protein: null,
    carbs: null,
    fats: null,
  };
}

function resetMeals() {
  mealRows = DEFAULT_MEALS.map(createMeal);
}

function mealTotals(meals = mealRows) {
  return meals.reduce(
    (totals, meal) => ({
      calories: totals.calories + (meal.calories || 0),
      protein: totals.protein + (meal.protein || 0),
      carbs: totals.carbs + (meal.carbs || 0),
      fats: totals.fats + (meal.fats || 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fats: 0 },
  );
}

function enteredMeals(meals = mealRows) {
  return meals.filter((meal) =>
    [meal.calories, meal.protein, meal.carbs, meal.fats].some((value) => Number.isFinite(value) && value > 0),
  );
}

function mealBreakdown(meals = mealRows) {
  return enteredMeals(meals)
    .map((meal) => `${meal.name}: ${meal.calories || 0} cal, ${meal.protein || 0}g protein, ${meal.carbs || 0}g carbs, ${meal.fats || 0}g fats`)
    .join("; ");
}

function formatMetric(value, metricKey) {
  const metric = METRICS[metricKey];
  if (value === null || value === undefined || Number.isNaN(value)) return "--";
  return `${Number(value).toLocaleString(undefined, {
    maximumFractionDigits: metric.decimals,
    minimumFractionDigits: metric.decimals,
  })}${metric.suffix}`;
}

function valueForCsv(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function escapeAttribute(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function rowToCsv(row) {
  return [
    row.date,
    row.bodyWeight,
    row.calories,
    row.protein,
    row.carbs,
    row.fats,
    row.workout,
    row.steps,
    "",
    row.notes,
  ].map(valueForCsv).join(",");
}

function renderMeals() {
  els.mealList.innerHTML = mealRows
    .map((meal) => `
      <article class="meal-card" data-meal-id="${meal.id}">
        <div class="meal-card-header">
          <input class="meal-name" data-field="name" value="${escapeAttribute(meal.name)}" aria-label="Meal name" />
          <button class="meal-remove" type="button" data-action="remove-meal">Remove</button>
        </div>
        <div class="meal-macros">
          <div>
            <label>Calories</label>
            <input data-field="calories" type="number" inputmode="numeric" value="${meal.calories ?? ""}" />
          </div>
          <div>
            <label>Protein</label>
            <input data-field="protein" type="number" inputmode="numeric" value="${meal.protein ?? ""}" />
          </div>
          <div>
            <label>Carbs</label>
            <input data-field="carbs" type="number" inputmode="numeric" value="${meal.carbs ?? ""}" />
          </div>
          <div>
            <label>Fats</label>
            <input data-field="fats" type="number" inputmode="numeric" value="${meal.fats ?? ""}" />
          </div>
        </div>
      </article>
    `)
    .join("");
  renderMealTotals();
}

function renderMealTotals() {
  const totals = mealTotals();
  els.mealCaloriesTotal.textContent = Math.round(totals.calories).toLocaleString();
  els.mealProteinTotal.textContent = `${Math.round(totals.protein).toLocaleString()}g`;
  els.mealCarbsTotal.textContent = `${Math.round(totals.carbs).toLocaleString()}g`;
  els.mealFatsTotal.textContent = `${Math.round(totals.fats).toLocaleString()}g`;
}

function averageFor(days, metricKey) {
  const values = rows
    .slice(-days)
    .map((row) => row[metricKey])
    .filter((value) => Number.isFinite(value));
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function renderAveragesTable() {
  els.averagesTable.innerHTML = `
    <div class="average-header">Metric</div>
    <div class="average-header">7 day</div>
    <div class="average-header">10 day</div>
    <div class="average-header">30 day</div>
    ${AVERAGE_METRICS.map((metricKey) => `
      <div class="average-label">${METRICS[metricKey].label}</div>
      <div>${formatMetric(averageFor(7, metricKey), metricKey)}</div>
      <div>${formatMetric(averageFor(10, metricKey), metricKey)}</div>
      <div>${formatMetric(averageFor(30, metricKey), metricKey)}</div>
    `).join("")}
  `;
}

function drawChart() {
  const ctx = els.chart.getContext("2d");
  const width = els.chart.width;
  const height = els.chart.height;
  const pad = 34;
  const metricKey = "bodyWeight";
  const points = rows.slice(-30).filter((row) => Number.isFinite(row[metricKey]));
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#f8fbff";
  ctx.fillRect(0, 0, width, height);

  if (points.length < 2) {
    ctx.fillStyle = "#687385";
    ctx.font = "28px system-ui";
    ctx.fillText("Add more entries to see a trend", 42, height / 2);
    return;
  }

  const values = points.map((row) => row[metricKey]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);

  ctx.strokeStyle = "#dde5ef";
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i += 1) {
    const y = pad + ((height - pad * 2) / 3) * i;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
  }

  const coords = points.map((row, index) => {
    const x = pad + ((width - pad * 2) / (points.length - 1)) * index;
    const y = height - pad - ((row[metricKey] - min) / span) * (height - pad * 2);
    return { x, y };
  });

  ctx.strokeStyle = "#1667f2";
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  coords.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();

  ctx.fillStyle = "#1667f2";
  coords.forEach((point) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "#687385";
  ctx.font = "22px system-ui";
  ctx.fillText(formatMetric(max, metricKey), pad, 26);
  ctx.fillText(formatMetric(min, metricKey), pad, height - 8);
}

function render() {
  const latest = rows.at(-1);
  els.currentWeight.textContent = latest?.bodyWeight ? latest.bodyWeight.toFixed(1) : "--";
  els.todayCalories.textContent = latest?.calories ? formatMetric(latest.calories, "calories") : "--";
  els.todayProtein.textContent = latest?.protein ? formatMetric(latest.protein, "protein") : "--";
  els.todaySteps.textContent = latest?.steps ? formatMetric(latest.steps, "steps") : "--";
  els.lastUpdated.textContent = latest ? `Latest entry: ${new Date(`${latest.date}T12:00:00`).toLocaleDateString()}` : "No entries loaded yet.";
  renderAveragesTable();
  els.entryList.innerHTML = rows
    .slice(-7)
    .reverse()
    .map((row) => `
      <article class="entry">
        <div>
          <strong>${new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong>
          <span class="entry-meta">${row.workout || "No workout logged"}</span>
          <div class="entry-badges">
            <span>${formatMetric(row.bodyWeight, "bodyWeight")}</span>
            <span>${formatMetric(row.calories, "calories")} cal</span>
            <span>${formatMetric(row.protein, "protein")} protein</span>
          </div>
        </div>
      </article>
    `)
    .join("") || `<p class="muted">No Daily Log entries loaded yet.</p>`;
  els.stagedList.innerHTML = stagedRows.length
    ? stagedRows
      .slice()
      .reverse()
      .map((row) => `
        <article class="entry">
          <div>
            <strong>${new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong>
            <span class="entry-meta">${row.meals?.length ? `${row.meals.length} meals/snacks` : row.workout || "Staged entry"}</span>
            <div class="entry-badges">
              <span>${formatMetric(row.bodyWeight, "bodyWeight")}</span>
              <span>${formatMetric(row.calories, "calories")} cal</span>
              <span>${formatMetric(row.protein, "protein")} protein</span>
            </div>
          </div>
        </article>
      `)
      .join("")
    : `<p class="muted">No staged entries yet.</p>`;
  drawChart();
}

function setActiveView(viewId) {
  els.views.forEach((view) => {
    view.hidden = view.id !== viewId;
  });
  els.tabButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === viewId);
  });
  if (viewId === "dashboardView") drawChart();
}

function formRow() {
  const data = new FormData(els.logForm);
  const totals = mealTotals();
  const userNotes = String(data.get("notes") || "").trim();
  const meals = enteredMeals();
  const mealsNote = mealBreakdown(meals);
  const notes = [userNotes, mealsNote ? `Meals: ${mealsNote}` : ""].filter(Boolean).join(" | ");

  return {
    date: data.get("date") || todayString(),
    bodyWeight: toNumber(data.get("bodyWeight")),
    calories: totals.calories || null,
    protein: totals.protein || null,
    carbs: totals.carbs || null,
    fats: totals.fats || null,
    workout: String(data.get("workout") || "").trim(),
    steps: toNumber(data.get("steps")),
    notes,
    meals,
  };
}

function clearLogForm() {
  els.logForm.reset();
  els.logDate.value = todayString();
  resetMeals();
  renderMeals();
}

async function loadRows() {
  const source = localStorage.getItem(SOURCE_KEY) || DEFAULT_SOURCE;
  els.sheetUrl.value = source;
  els.syncStatus.textContent = "Syncing";

  try {
    const response = await fetch(source, { cache: "no-store" });
    if (!response.ok) throw new Error(`Sheet returned ${response.status}`);
    const csv = await response.text();
    const parsed = rowsFromCsv(csv);
    if (!parsed.length) throw new Error("No dated rows found");
    sheetRows = parsed;
    els.syncStatus.textContent = "Synced";
  } catch (error) {
    sheetRows = [];
    els.syncStatus.textContent = "Needs sheet";
    els.lastUpdated.textContent = "Publish the Daily Log tab to load entries.";
  }

  stagedRows = loadStagedRows();
  mergeRows();
  render();
}

els.tabButtons.forEach((button) => {
  button.addEventListener("click", () => setActiveView(button.dataset.view));
});
els.refreshButton.addEventListener("click", () => loadRows());
els.saveSourceButton.addEventListener("click", () => {
  localStorage.setItem(SOURCE_KEY, els.sheetUrl.value.trim() || DEFAULT_SOURCE);
  loadRows();
});
els.todayButton.addEventListener("click", () => {
  els.logDate.value = todayString();
});
els.clearLogButton.addEventListener("click", clearLogForm);
els.addMealButton.addEventListener("click", () => {
  mealRows.push(createMeal(`Meal ${mealRows.length + 1}`));
  renderMeals();
});
els.mealList.addEventListener("input", (event) => {
  const card = event.target.closest(".meal-card");
  const field = event.target.dataset.field;
  if (!card || !field) return;
  const meal = mealRows.find((item) => item.id === card.dataset.mealId);
  if (!meal) return;
  meal[field] = field === "name" ? event.target.value : toNumber(event.target.value);
  renderMealTotals();
});
els.mealList.addEventListener("click", (event) => {
  if (event.target.dataset.action !== "remove-meal") return;
  const card = event.target.closest(".meal-card");
  mealRows = mealRows.filter((meal) => meal.id !== card.dataset.mealId);
  if (!mealRows.length) mealRows.push(createMeal());
  renderMeals();
});
els.logForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const entry = formRow();
  stagedRows = [...stagedRows.filter((row) => row.date !== entry.date), entry].sort((a, b) => a.date.localeCompare(b.date));
  saveStagedRows();
  els.csvOutput.value = rowToCsv(entry);
  mergeRows();
  render();
});
els.copyRowButton.addEventListener("click", async () => {
  const rowText = els.csvOutput.value || rowToCsv(formRow());
  els.csvOutput.value = rowText;
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(rowText);
  }
});
els.clearStagedButton.addEventListener("click", () => {
  stagedRows = [];
  saveStagedRows();
  mergeRows();
  render();
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;
  els.installButton.hidden = false;
});

els.installButton.addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  els.installButton.hidden = true;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("service-worker.js");
}

clearLogForm();
loadRows();
