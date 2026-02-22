// ---------------------
// CONFIGURATION
// ---------------------
// We keep all "magic numbers" in one place so the code is easy to tweak.

const CONFIG = {
  cellWidth: 80,       // Width of each matrix cell (pixels)
  cellHeight: 60,      // Height of each matrix cell
  marginTop: 50,       // Space for title / top axis
  marginRight: 120,    // Space for the legend on the right
  marginBottom: 30,    // Space below the matrix
  marginLeft: 80,      // Space for month labels on the left
  legendWidth: 20,     // Width of the color legend bar
  legendHeight: 200,   // Height of the color legend bar
};

// Month names for the y-axis labels
const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

// ---------------------
// STATE
// ---------------------
// `currentMode` tracks whether we're showing "max" or "min" temperature.
// Clicking any cell toggles this.
let currentMode = "max";

// ---------------------
// DATA LOADING & PROCESSING
// ---------------------

/**
 * loadAndProcessData()
 * 
 * Loads the CSV, parses dates/numbers, filters to the last 10 years,
 * and aggregates daily data into monthly summaries.
 *
 * KEY D3 CONCEPT – d3.csv():
 *   D3 can fetch and parse CSV files. The second argument is a "row accessor"
 *   that converts each row's strings into proper JS types.
 *
 * Returns: { monthlyData, dailyByMonth, years, temperatureExtent }
 */
async function loadAndProcessData() {
  // d3.csv returns a Promise of an array of objects, one per row.
  // The row accessor (2nd arg) converts strings → Date/Number on the fly.
  const raw = await d3.csv("temperature_daily.csv", (d) => ({
    date: new Date(d.date),
    max: +d.max_temperature,   // The "+" converts string → number
    min: +d.min_temperature,
  }));

  // --- Determine the last 10 years in the dataset ---
  // We find the max year, then keep only rows in [maxYear-9 .. maxYear].
  const allYears = Array.from(new Set(raw.map((d) => d.date.getFullYear())));
  allYears.sort((a, b) => a - b);
  const lastYear = allYears[allYears.length - 1];          // 2017
  const firstYear = lastYear - 9;                           // 2008
  const years = allYears.filter((y) => y >= firstYear);     // [2008..2017]

  const filtered = raw.filter((d) => d.date.getFullYear() >= firstYear);

  // --- Aggregate daily → monthly ---
  // We use d3.rollup() which is like a "GROUP BY" in SQL.
  // It groups rows by (year, month) and applies a reducer function.
  //
  // KEY D3 CONCEPT – d3.rollup(data, reducer, ...keys):
  //   Groups data by each key function, then applies the reducer to each leaf group.
  //   Returns a nested Map: Map<year, Map<month, reducedValue>>

  // monthlyMap: Map<year, Map<month, {maxTemp, minTemp}>>
  const monthlyMap = d3.rollup(
    filtered,
    (days) => ({
      maxTemp: d3.max(days, (d) => d.max),    // Highest daily max in the month
      minTemp: d3.min(days, (d) => d.min),    // Lowest daily min in the month
    }),
    (d) => d.date.getFullYear(),               // Group key 1: year
    (d) => d.date.getMonth()                   // Group key 2: month (0-indexed)
  );

  // Flatten the nested Map into a simple array of objects — easier to bindwith D3.
  const monthlyData = [];
  for (const [year, monthMap] of monthlyMap) {
    for (const [month, temps] of monthMap) {
      monthlyData.push({ year, month, ...temps });
    }
  }

  // --- Also keep daily data grouped by (year, month) for the mini line charts ---
  // dailyByMonth: Map<"year-month", [array of daily records]>
  const dailyByMonth = d3.group(filtered, (d) =>
    `${d.date.getFullYear()}-${d.date.getMonth()}`
  );

  // --- Compute the overall temperature range (used for the color scale) ---
  const temperatureExtent = [
    d3.min(monthlyData, (d) => d.minTemp),
    d3.max(monthlyData, (d) => d.maxTemp),
  ];

  return { monthlyData, dailyByMonth, years, temperatureExtent };
}

// ---------------------
// COLOR SCALE
// ---------------------

/**
 * createColorScale(extent)
 *
 * Returns a D3 sequential color scale that maps a temperature value
 * to a color.
 *
 * KEY D3 CONCEPT – d3.scaleSequential(interpolator):
 *   Maps a continuous numeric domain to a continuous color range.
 *   We REVERSE the interpolator because RdYlBu goes Red→Blue,
 *   but we want hot=red (high temp) and cold=blue (low temp).
 */
function createColorScale(extent) {
  return d3.scaleSequential()
    .domain(extent)                          // e.g., [5, 38]
    .interpolator(d3.interpolateRdYlBu)      // Red-Yellow-Blue palette
    // NOTE: We reverse the domain so high temp = red, low temp = blue.
    // RdYlBu naturally maps low→red, high→blue, so flipping domain reverses it.
    .domain([extent[1], extent[0]]);
}

// ---------------------
// DRAWING FUNCTIONS
// ---------------------

/**
 * drawMatrix(svg, monthlyData, dailyByMonth, years, colorScale)
 *
 * Draws the main grid of colored rectangles.
 *
 * KEY D3 CONCEPT – scaleBand():
 *   Divides a range into evenly-spaced bands (like a bar chart axis).
 *   Perfect for categorical axes like year and month.
 *
 * KEY D3 CONCEPT – data join with .join("g"):
 *   .selectAll().data().join() is D3's core pattern.
 *   It creates/updates/removes DOM elements to match the data array.
 */
function drawMatrix(svg, monthlyData, dailyByMonth, years, colorScale) {
  const { cellWidth, cellHeight, marginLeft, marginTop } = CONFIG;

  // --- Band scales for positioning ---
  // xScale maps year → pixel x-position
  const xScale = d3.scaleBand()
    .domain(years)
    .range([marginLeft, marginLeft + years.length * cellWidth]);

  // yScale maps month index (0–11) → pixel y-position
  const yScale = d3.scaleBand()
    .domain(d3.range(12))  // [0, 1, 2, ..., 11]
    .range([marginTop, marginTop + 12 * cellHeight]);

  // --- Create one <g> group per data point (year-month pair) ---
  const cells = svg.selectAll(".cell")
    .data(monthlyData, (d) => `${d.year}-${d.month}`)   // Key function for identity
    .join("g")
    .attr("class", "cell")
    .attr("transform", (d) => `translate(${xScale(d.year)}, ${yScale(d.month)})`);

  // --- Draw the colored rectangle in each cell ---
  cells.append("rect")
    .attr("width", cellWidth - 1)       // -1 for a tiny gap between cells
    .attr("height", cellHeight - 1)
    .attr("rx", 3)                      // Rounded corners for aesthetics
    .attr("fill", (d) => colorScale(currentMode === "max" ? d.maxTemp : d.minTemp));

  // --- Draw mini line charts ---
  drawMiniLineCharts(cells, dailyByMonth, colorScale);

  // --- Draw axes ---
  drawAxes(svg, xScale, yScale, years);

  // --- Store scales on the SVG for later use in updates ---
  svg.node().__scales = { xScale, yScale };

  return cells;
}

/**
 * drawMiniLineCharts(cells, dailyByMonth, colorScale)
 *
 * Inside each cell, draws a tiny line chart showing how daily temperature
 * changes throughout the month.
 *
 * KEY D3 CONCEPT – d3.line():
 *   A generator that takes an array of data points and produces an SVG
 *   path string (the "d" attribute of <path>). You tell it how to get
 *   x and y from each data point.
 */
function drawMiniLineCharts(cells, dailyByMonth, colorScale) {
  const { cellWidth, cellHeight } = CONFIG;

  // Small padding inside the cell so the line doesn't touch the edges
  const pad = 5;
  const chartW = cellWidth - 1 - pad * 2;
  const chartH = cellHeight - 1 - pad * 2;

  cells.each(function (d) {
    const g = d3.select(this);
    const key = `${d.year}-${d.month}`;
    const dailyData = dailyByMonth.get(key);
    if (!dailyData || dailyData.length === 0) return;

    // Sort by date so the line goes left-to-right chronologically
    dailyData.sort((a, b) => a.date - b.date);

    // xMini: maps day index (0..N-1) → horizontal pixel position within cell
    const xMini = d3.scaleLinear()
      .domain([0, dailyData.length - 1])
      .range([pad, pad + chartW]);

    // yMini: maps temperature → vertical pixel position within cell
    // We pick the appropriate column (max or min) for the y-values.
    const tempValues = dailyData.map((dd) =>
      currentMode === "max" ? dd.max : dd.min
    );
    const [lo, hi] = d3.extent(tempValues);
    const yMini = d3.scaleLinear()
      .domain([lo, hi])
      .range([pad + chartH, pad]);   // SVG y is flipped: larger y = lower on screen

    // Line generator: turns our daily data into a path string
    const lineGen = d3.line()
      .x((dd, i) => xMini(i))
      .y((dd) => yMini(currentMode === "max" ? dd.max : dd.min));

    // Append the <path> element
    g.append("path")
      .datum(dailyData)
      .attr("class", "mini-line")
      .attr("d", lineGen)
      .attr("fill", "none")
      .attr("stroke", "rgba(0,0,0,0.5)")   // Semi-transparent black line
      .attr("stroke-width", 1.2);
  });
}

/**
 * drawAxes(svg, xScale, yScale, years)
 *
 * Draws the year labels on top (x-axis) and month labels on the left (y-axis).
 *
 * KEY D3 CONCEPT – d3.axisTop() / d3.axisLeft():
 *   These generate SVG axis elements with tick marks and labels.
 *   We customize them by removing the tick lines (tickSize(0)).
 */
function drawAxes(svg, xScale, yScale, years) {
  // X-axis (years at the top)
  svg.append("g")
    .attr("class", "axis")
    .attr("transform", `translate(0, ${CONFIG.marginTop})`)
    .call(
      d3.axisTop(xScale)
        .tickSize(0)           // No tick lines, just labels
        .tickFormat(String)    // Show year as plain text
    )
    .select(".domain").remove();   // Remove the axis line

  // Y-axis (months on the left)
  svg.append("g")
    .attr("class", "axis")
    .attr("transform", `translate(${CONFIG.marginLeft}, 0)`)
    .call(
      d3.axisLeft(yScale)
        .tickSize(0)
        .tickFormat((m) => MONTH_NAMES[m])   // Convert 0→"Jan", 1→"Feb", etc.
    )
    .select(".domain").remove();
}

// ---------------------
// TOOLTIP
// ---------------------

/**
 * setupTooltip(cells)
 *
 * Adds mouse event listeners to each cell for the tooltip.
 *
 * KEY D3 CONCEPT – .on("event", handler):
 *   D3 selections can attach event listeners. The handler receives
 *   (event, datum) where datum is the data object bound to the element.
 */
function setupTooltip(cells) {
  const tooltip = d3.select("#tooltip");

  cells
    .on("mouseover", (event, d) => {
      // Show the tooltip and populate it with info
      tooltip
        .style("opacity", 1)
        .html(
          `<strong>${MONTH_NAMES[d.month]} ${d.year}</strong><br/>` +
          `Max Temp: ${d.maxTemp}°C<br/>` +
          `Min Temp: ${d.minTemp}°C`
        );
    })
    .on("mousemove", (event) => {
      // Move the tooltip to follow the cursor
      tooltip
        .style("left", (event.pageX + 15) + "px")
        .style("top", (event.pageY - 30) + "px");
    })
    .on("mouseout", () => {
      // Hide the tooltip
      tooltip.style("opacity", 0);
    });
}

// ---------------------
// CLICK-TO-TOGGLE
// ---------------------

/**
 * setupClickToggle(svg, cells, monthlyData, dailyByMonth, colorScale, temperatureExtent)
 *
 * When any cell is clicked, we toggle between max and min temperature mode.
 * This requires:
 *   1. Updating the cell fill colors
 *   2. Redrawing the mini line charts
 *   3. Updating the legend
 *   4. Updating the label text
 *
 * KEY D3 CONCEPT – .transition():
 *   Creates a smooth animated change. We use it so the color change
 *   isn't jarring — the cells smoothly transition to new colors.
 */
function setupClickToggle(svg, cells, monthlyData, dailyByMonth, colorScale, temperatureExtent) {
  cells.on("click", () => {
    // Toggle the mode
    currentMode = currentMode === "max" ? "min" : "max";

    // Update the label text
    d3.select("#mode-label").text(
      currentMode === "max" ? "Maximum" : "Minimum"
    );

    // Update cell colors with a smooth transition
    cells.select("rect")
      .transition()
      .duration(400)
      .attr("fill", (d) => colorScale(currentMode === "max" ? d.maxTemp : d.minTemp));

    // Redraw mini line charts (remove old ones first)
    cells.selectAll(".mini-line").remove();
    drawMiniLineCharts(cells, dailyByMonth, colorScale);

    // Redraw legend
    svg.selectAll(".legend").remove();
    drawLegend(svg, colorScale, temperatureExtent);
  });
}

// ---------------------
// LEGEND
// ---------------------

/**
 * drawLegend(svg, colorScale, extent)
 *
 * Draws a vertical color gradient bar on the right side with an axis
 * showing the temperature values.
 *
 * KEY D3 CONCEPT – <linearGradient> + <rect>:
 *   SVG doesn't natively do gradient fills in a data-driven way,
 *   so we define a <linearGradient> in <defs> with multiple <stop>
 *   elements, then fill a <rect> with that gradient.
 */
function drawLegend(svg, colorScale, extent) {
  const { marginLeft, marginTop, cellWidth, legendWidth, legendHeight } = CONFIG;
  const years = svg.node().__scales ? svg.node().__scales.xScale.domain() : [];
  const legendX = marginLeft + years.length * cellWidth + 30;
  const legendY = marginTop + 30;

  const legendGroup = svg.append("g")
    .attr("class", "legend")
    .attr("transform", `translate(${legendX}, ${legendY})`);

  // Title for the legend
  legendGroup.append("text")
    .attr("x", 0)
    .attr("y", -12)
    .attr("font-size", "12px")
    .attr("font-weight", "bold")
    .text(currentMode === "max" ? "Max Temp (°C)" : "Min Temp (°C)");

  // --- Build gradient stops ---
  // We sample the color scale at many points to create a smooth gradient.
  const numStops = 20;
  const defs = svg.append("defs");
  const gradientId = "temp-gradient";
  defs.selectAll("#" + gradientId).remove();   // Remove old gradient if any

  const gradient = defs.append("linearGradient")
    .attr("id", gradientId)
    .attr("x1", "0%").attr("y1", "0%")     // Gradient goes from top...
    .attr("x2", "0%").attr("y2", "100%");   // ...to bottom

  // Sample colors from high temp (top) to low temp (bottom)
  for (let i = 0; i <= numStops; i++) {
    const t = i / numStops;
    const value = extent[1] - t * (extent[1] - extent[0]);   // high → low
    gradient.append("stop")
      .attr("offset", `${t * 100}%`)
      .attr("stop-color", colorScale(value));
  }

  // Draw the gradient rectangle
  legendGroup.append("rect")
    .attr("width", legendWidth)
    .attr("height", legendHeight)
    .style("fill", `url(#${gradientId})`);

  // --- Legend axis ---
  // A linear scale from high (top) to low (bottom), shown as a right-side axis.
  const legendScale = d3.scaleLinear()
    .domain([extent[1], extent[0]])      // High temp at top, low at bottom
    .range([0, legendHeight]);

  legendGroup.append("g")
    .attr("transform", `translate(${legendWidth}, 0)`)
    .call(
      d3.axisRight(legendScale)
        .ticks(6)
        .tickFormat((d) => `${d}°`)
    );
}

/**
 * main()
 *
 * Orchestrates everything:
 *   1. Load data
 *   2. Create SVG
 *   3. Draw matrix, legend, tooltip, click handler
 *
 * We use async/await because d3.csv() returns a Promise.
 */
async function main() {
  // Step 1: Load & process data
  const { monthlyData, dailyByMonth, years, temperatureExtent } =
    await loadAndProcessData();

  // Step 2: Compute overall SVG dimensions
  const svgWidth =
    CONFIG.marginLeft +
    years.length * CONFIG.cellWidth +
    CONFIG.marginRight;
  const svgHeight =
    CONFIG.marginTop +
    12 * CONFIG.cellHeight +
    CONFIG.marginBottom;

  // Step 3: Create the SVG element inside the #chart div
  const svg = d3.select("#chart")
    .append("svg")
    .attr("width", svgWidth)
    .attr("height", svgHeight);

  // Step 4: Create color scale
  const colorScale = createColorScale(temperatureExtent);

  // Step 5: Draw the matrix cells (colored rectangles + mini line charts)
  const cells = drawMatrix(svg, monthlyData, dailyByMonth, years, colorScale);

  // Step 6: Draw the color legend
  drawLegend(svg, colorScale, temperatureExtent);

  // Step 7: Add tooltip behavior
  setupTooltip(cells);

  // Step 8: Add click-to-toggle behavior
  setupClickToggle(svg, cells, monthlyData, dailyByMonth, colorScale, temperatureExtent);
}

main();
