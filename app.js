/**
 * Timetable Scheduler Web Application - Core Engine & UI Logic
 */

// ==========================================
// 1. Core Constraint Solver & Heuristics
// ==========================================

function getDatesInRange(startDateStr, endDateStr) {
    const dates = [];
    let current = new Date(startDateStr);
    const end = new Date(endDateStr);
    while (current <= end) {
        dates.push(current.toISOString().split('T')[0]);
        current.setDate(current.getDate() + 1);
    }
    return dates;
}

function solveTimetable(config) {
    const dates = getDatesInRange(config.startDate, config.endDate);
    if (dates.length === 0) {
        return { assignments: [], violations: ["Start date must be before or equal to End date."], isValid: false, alternates: [] };
    }

    const { resources, departments, mappings, shiftHours } = config;

    const resourceMap = new Map(resources.map(r => [r.id, r]));
    const departmentMap = new Map(departments.map(d => [d.id, d]));
    
    const mappingBounds = new Map();
    const feasibilityMap = new Map();

    resources.forEach(r => {
        departments.forEach(d => {
            feasibilityMap.set(`${r.id}_${d.id}`, false);
        });
    });

    mappings.forEach(m => {
        const key = `${m.resourceId}_${m.deptId}`;
        feasibilityMap.set(key, m.isFeasible);
        mappingBounds.set(key, { minDays: m.minDays || 0, maxDays: m.maxDays ?? Infinity });
    });

    function evaluateSchedule(matrix) {
        let score = 0;
        const violations = [];

        for (const date of dates) {
            for (const r of resources) {
                const assignedDept = matrix[date]?.[r.id];
                if (assignedDept) {
                    if (r.absentDays.includes(date)) {
                        score += 100000;
                        violations.push(`Resource ${r.name} is scheduled on absent day ${date}.`);
                    }
                    const isFeasible = feasibilityMap.get(`${r.id}_${assignedDept}`);
                    if (!isFeasible) {
                        score += 100000;
                        violations.push(`Resource ${r.name} is mapped to department ${departmentMap.get(assignedDept)?.name || assignedDept} which is not feasible.`);
                    }
                }
            }
        }

        const resourceHours = {};
        resources.forEach(r => { resourceHours[r.id] = 0; });
        
        const resourceDeptDays = {};
        resources.forEach(r => { resourceDeptDays[r.id] = {}; });

        for (const date of dates) {
            for (const r of resources) {
                const deptId = matrix[date]?.[r.id];
                if (deptId) {
                    resourceHours[r.id] += shiftHours;
                    resourceDeptDays[r.id][deptId] = (resourceDeptDays[r.id][deptId] || 0) + 1;
                }
            }
        }

        resources.forEach(r => {
            const hrs = resourceHours[r.id];
            if (hrs < r.minHours) {
                const diff = r.minHours - hrs;
                score += diff * 10; // Lower penalty for resource hours deviation
                violations.push(`Resource ${r.name} worked ${hrs} hrs (min target: ${r.minHours} hrs, shortfall of ${diff} hrs).`);
            }
            if (hrs > r.maxHours) {
                const diff = hrs - r.maxHours;
                score += diff * 10; // Lower penalty for resource hours deviation
                violations.push(`Resource ${r.name} worked ${hrs} hrs (max limit: ${r.maxHours} hrs, excess of ${diff} hrs).`);
            }
        });

        const deptHours = {};
        departments.forEach(d => { deptHours[d.id] = 0; });

        for (const date of dates) {
            for (const r of resources) {
                const deptId = matrix[date]?.[r.id];
                if (deptId) {
                    deptHours[deptId] += shiftHours;
                }
            }
        }

        departments.forEach(d => {
            const hrs = deptHours[d.id];
            if (hrs < d.minHours) {
                const diff = d.minHours - hrs;
                score += diff * 500; // Much higher penalty for department shortfall
                violations.push(`Department ${d.name} received ${hrs} hrs (min target: ${d.minHours} hrs, shortfall of ${diff} hrs).`);
            }
            if (hrs > d.maxHours) {
                const diff = hrs - d.maxHours;
                score += diff * 500; // Much higher penalty for department capacity excess
                violations.push(`Department ${d.name} received ${hrs} hrs (max limit: ${d.maxHours} hrs, excess of ${diff} hrs).`);
            }
        });

        resources.forEach(r => {
            departments.forEach(d => {
                const days = resourceDeptDays[r.id][d.id] || 0;
                const bounds = mappingBounds.get(`${r.id}_${d.id}`);
                if (bounds) {
                    if (days < bounds.minDays) {
                        const diff = bounds.minDays - days;
                        score += diff * 1000;
                        violations.push(`Resource ${r.name} scheduled for ${days} days in ${d.name} (min limit: ${bounds.minDays} days).`);
                    }
                    if (days > bounds.maxDays) {
                        const diff = days - bounds.maxDays;
                        score += diff * 1000;
                        violations.push(`Resource ${r.name} scheduled for ${days} days in ${d.name} (max limit: ${bounds.maxDays} days).`);
                    }
                }
            });
        });

        return { score, violations };
    }

    function findBestMatrix(seed) {
        const matrix = {};
        dates.forEach(date => {
            matrix[date] = {};
            resources.forEach(r => {
                if (r.absentDays.includes(date)) {
                    matrix[date][r.id] = null;
                    return;
                }
                const feasibleDepts = departments.filter(d => feasibilityMap.get(`${r.id}_${d.id}`));
                if (feasibleDepts.length === 0) {
                    matrix[date][r.id] = null;
                } else {
                    if (Math.random() < 0.4) {
                        matrix[date][r.id] = null;
                    } else {
                        const chosen = feasibleDepts[Math.floor(Math.random() * feasibleDepts.length)];
                        matrix[date][r.id] = chosen.id;
                    }
                }
            });
        });

        let currentEval = evaluateSchedule(matrix);
        let bestMatrix = JSON.parse(JSON.stringify(matrix));
        let bestEval = currentEval;

        let temp = 100.0;
        const coolingRate = 0.98;
        const iterations = 500;

        for (let i = 0; i < iterations; i++) {
            if (bestEval.score === 0) break;

            const randDate = dates[Math.floor(Math.random() * dates.length)];
            const randRes = resources[Math.floor(Math.random() * resources.length)];

            if (randRes.absentDays.includes(randDate)) continue;

            const oldAssignment = matrix[randDate][randRes.id];
            const feasibleDepts = departments.filter(d => feasibilityMap.get(`${randRes.id}_${d.id}`));
            
            const choices = [null, ...feasibleDepts.map(d => d.id)].filter(c => c !== oldAssignment);
            if (choices.length === 0) continue;

            const newAssignment = choices[Math.floor(Math.random() * choices.length)];
            matrix[randDate][randRes.id] = newAssignment;

            const nextEval = evaluateSchedule(matrix);

            if (nextEval.score < currentEval.score || Math.random() < Math.exp((currentEval.score - nextEval.score) / temp)) {
                currentEval = nextEval;
                if (currentEval.score < bestEval.score) {
                    bestMatrix = JSON.parse(JSON.stringify(matrix));
                    bestEval = currentEval;
                }
            } else {
                matrix[randDate][randRes.id] = oldAssignment;
            }

            temp *= coolingRate;
        }

        return { matrix: bestMatrix, score: bestEval.score, violations: bestEval.violations };
    }

    const solutions = [];
    const maxRestarts = 20;
    
    for (let attempt = 0; attempt < maxRestarts; attempt++) {
        const sol = findBestMatrix(attempt);
        const matrixStr = JSON.stringify(sol.matrix);
        if (!solutions.some(s => s.hash === matrixStr)) {
            solutions.push({
                matrix: sol.matrix,
                score: sol.score,
                violations: sol.violations,
                hash: matrixStr
            });
        }
    }

    solutions.sort((a, b) => a.score - b.score);
    const bestSol = solutions[0];
    
    function matrixToAssignments(matrix) {
        const list = [];
        for (const date of dates) {
            for (const r of resources) {
                const deptId = matrix[date]?.[r.id];
                list.push({
                    date,
                    resourceId: r.id,
                    deptId: deptId || "",
                    hours: deptId ? shiftHours : 0
                });
            }
        }
        return list;
    }

    const alternates = solutions
        .filter(s => s.score === bestSol.score)
        .slice(0, 5)
        .map(s => ({
            assignments: matrixToAssignments(s.matrix),
            violations: s.violations,
            isValid: s.score === 0
        }));

    return {
        assignments: matrixToAssignments(bestSol.matrix),
        violations: bestSol.violations,
        isValid: bestSol.score === 0,
        alternates
    };
}

// ==========================================
// 2. Excel Import / Export Mechanics
// ==========================================

function downloadExcelTemplate() {
    const wb = XLSX.utils.book_new();

    const settingsData = [
        ["Setting Parameter", "Value", "Explanation / Format"],
        ["Start Date", "2026-08-01", "Plan horizon start (YYYY-MM-DD)"],
        ["End Date", "2026-08-07", "Plan horizon end (YYYY-MM-DD)"],
        ["Standard Shift Hours", 8, "Hours for a single daily assignment (usually 8)"],
        ["Weekend Default Absent", "Yes", "Mark Sat & Sun as off days (Yes / No)"]
    ];
    const wsSettings = XLSX.utils.aoa_to_sheet(settingsData);
    XLSX.utils.book_append_sheet(wb, wsSettings, "Settings");

    const resourcesData = [
        ["Resource ID", "Name", "Min Hours Needed", "Max Hours Allowed", "Specific Absent Dates"],
        ["R1", "Dr. Agnelia", 24, 40, "2026-08-03"],
        ["R2", "Dr. Jessica", 16, 40, ""],
        ["R3", "Dr. Robert", 32, 48, "2026-08-04, 2026-08-05"],
        ["R4", "Dr. Smith", 8, 24, ""]
    ];
    const wsResources = XLSX.utils.aoa_to_sheet(resourcesData);
    XLSX.utils.book_append_sheet(wb, wsResources, "Resources");

    const deptsData = [
        ["Department ID", "Name", "Min Total Hours Required", "Max Hours Capacity"],
        ["D1", "Cardiology", 40, 80],
        ["D2", "Pediatrics", 24, 60],
        ["D3", "Emergency", 16, 48]
    ];
    const wsDepts = XLSX.utils.aoa_to_sheet(deptsData);
    XLSX.utils.book_append_sheet(wb, wsDepts, "Departments");

    const mappingData = [
        ["Resource ID", "Department ID", "Is Feasible (Yes/No)", "Min Days In Dept", "Max Days In Dept"],
        ["R1", "D1", "Yes", 2, 5],
        ["R1", "D2", "Yes", 0, 3],
        ["R1", "D3", "No", 0, 0],
        ["R2", "D1", "No", 0, 0],
        ["R2", "D2", "Yes", 1, 4],
        ["R2", "D3", "Yes", 1, 3],
        ["R3", "D1", "Yes", 2, 6],
        ["R3", "D2", "No", 0, 0],
        ["R3", "D3", "Yes", 1, 4],
        ["R4", "D1", "Yes", 1, 2],
        ["R4", "D2", "Yes", 1, 2],
        ["R4", "D3", "Yes", 0, 2]
    ];
    const wsMapping = XLSX.utils.aoa_to_sheet(mappingData);
    XLSX.utils.book_append_sheet(wb, wsMapping, "Mappings");

    XLSX.writeFile(wb, "Timetable_Scheduler_Template.xlsx");
}

function parseExcelWorkbook(arrayBuffer) {
    let workbook;
    try {
        const data = new Uint8Array(arrayBuffer);
        workbook = XLSX.read(data, { type: 'array' });
    } catch (e) {
        throw "Could not parse file. Please upload a valid Excel spreadsheet.";
    }

    const requiredSheets = ["Settings", "Resources", "Departments", "Mappings"];
    for (const sheet of requiredSheets) {
        if (!workbook.SheetNames.includes(sheet)) {
            throw `Missing required worksheet: "${sheet}". Please download the template and use its structure.`;
        }
    }

    const settingsSheet = workbook.Sheets["Settings"];
    const settingsRows = XLSX.utils.sheet_to_json(settingsSheet, { header: 1 });
    const settings = {};
    
    settingsRows.forEach((row) => {
        if (row && row[0]) {
            const key = String(row[0]).trim();
            const val = row[1];
            settings[key] = val;
        }
    });

    const startDateRaw = settings["Start Date"];
    const endDateRaw = settings["End Date"];
    const shiftHoursRaw = settings["Standard Shift Hours"];
    const weekendDefaultRaw = settings["Weekend Default Absent"];

    if (!startDateRaw || isNaN(Date.parse(startDateRaw))) {
        throw "Settings Tab error: 'Start Date' is empty or invalid. Please use YYYY-MM-DD.";
    }
    if (!endDateRaw || isNaN(Date.parse(endDateRaw))) {
        throw "Settings Tab error: 'End Date' is empty or invalid. Please use YYYY-MM-DD.";
    }
    const shiftHours = Number(shiftHoursRaw);
    if (isNaN(shiftHours) || shiftHours <= 0 || shiftHours > 24) {
        throw "Settings Tab error: 'Standard Shift Hours' must be a number between 1 and 24.";
    }
    const weekendDefault = String(weekendDefaultRaw).trim().toLowerCase() === "yes";

    const resourcesSheet = workbook.Sheets["Resources"];
    const resRows = XLSX.utils.sheet_to_json(resourcesSheet, { header: 1 });
    if (resRows.length < 2) {
        throw "Resources Tab: Please define at least one resource row.";
    }

    const resources = [];
    for (let i = 1; i < resRows.length; i++) {
        const row = resRows[i];
        if (!row || row.length === 0 || !row[0]) continue;

        const id = String(row[0]).trim();
        const name = String(row[1] || id).trim();
        const minHrs = Number(row[2]);
        const maxHrs = Number(row[3]);
        const offDaysRaw = String(row[4] || "").trim();

        if (isNaN(minHrs) || minHrs < 0) {
            throw `Resources Tab (Row ${i + 1}, Col 'Min Hours Needed'): Must be a valid non-negative number.`;
        }
        if (isNaN(maxHrs) || maxHrs < minHrs) {
            throw `Resources Tab (Row ${i + 1}, Col 'Max Hours Allowed'): Must be greater than or equal to Min Hours.`;
        }

        let absentDays = [];
        if (offDaysRaw) {
            absentDays = offDaysRaw.split(/[,\n]/).map(d => d.trim()).filter(d => d.length > 0);
            for (const d of absentDays) {
                if (isNaN(Date.parse(d))) {
                    throw `Resources Tab (Row ${i + 1}, Col 'Specific Absent Dates'): '${d}' is not a valid date.`;
                }
            }
        }

        if (weekendDefault) {
            const start = new Date(startDateRaw);
            const end = new Date(endDateRaw);
            let current = new Date(start);
            while (current <= end) {
                const day = current.getDay();
                if (day === 0 || day === 6) {
                    const dStr = current.toISOString().split('T')[0];
                    if (!absentDays.includes(dStr)) absentDays.push(dStr);
                }
                current.setDate(current.getDate() + 1);
            }
        }

        resources.push({ id, name, minHours: minHrs, maxHours: maxHrs, absentDays });
    }

    const deptsSheet = workbook.Sheets["Departments"];
    const deptRows = XLSX.utils.sheet_to_json(deptsSheet, { header: 1 });
    if (deptRows.length < 2) {
        throw "Departments Tab: Please define at least one department row.";
    }

    const departments = [];
    for (let i = 1; i < deptRows.length; i++) {
        const row = deptRows[i];
        if (!row || row.length === 0 || !row[0]) continue;

        const id = String(row[0]).trim();
        const name = String(row[1] || id).trim();
        const minHrs = Number(row[2]);
        const maxHrs = Number(row[3]);

        if (isNaN(minHrs) || minHrs < 0) {
            throw `Departments Tab (Row ${i + 1}, Col 'Min Total Hours Required'): Must be a non-negative number.`;
        }
        if (isNaN(maxHrs) || maxHrs < minHrs) {
            throw `Departments Tab (Row ${i + 1}, Col 'Max Hours Capacity'): Must be greater than or equal to Min Hours.`;
        }

        departments.push({ id, name, minHours: minHrs, maxHours: maxHrs });
    }

    const mapSheet = workbook.Sheets["Mappings"];
    const mapRows = XLSX.utils.sheet_to_json(mapSheet, { header: 1 });
    if (mapRows.length < 2) {
        throw "Mappings Tab: Please define feasibility mappings.";
    }

    const mappings = [];
    for (let i = 1; i < mapRows.length; i++) {
        const row = mapRows[i];
        if (!row || row.length === 0 || !row[0]) continue;

        const resId = String(row[0]).trim();
        const deptId = String(row[1]).trim();
        const isFeasibleRaw = String(row[2] || "").trim().toLowerCase();
        const minDays = Number(row[3] || 0);
        const maxDays = Number(row[4] === undefined ? 999 : row[4]);

        const isFeasible = isFeasibleRaw === "yes" || isFeasibleRaw === "true";

        if (!resources.some(r => r.id === resId)) {
            throw `Mappings Tab (Row ${i + 1}, Col 'Resource ID'): Resource ID "${resId}" does not exist in Resources tab.`;
        }
        if (!departments.some(d => d.id === deptId)) {
            throw `Mappings Tab (Row ${i + 1}, Col 'Department ID'): Department ID "${deptId}" does not exist in Departments tab.`;
        }
        if (isNaN(minDays) || minDays < 0) {
            throw `Mappings Tab (Row ${i + 1}, Col 'Min Days In Dept'): Must be a non-negative number.`;
        }
        if (isNaN(maxDays) || maxDays < minDays) {
            throw `Mappings Tab (Row ${i + 1}, Col 'Max Days In Dept'): Must be greater than or equal to Min Days.`;
        }

        mappings.push({ resourceId: resId, deptId, isFeasible, minDays, maxDays });
    }

    return {
        startDate: startDateRaw,
        endDate: endDateRaw,
        shiftHours,
        resources,
        departments,
        mappings
    };
}

// ==========================================
// 3. UI Interactions & Page Controller
// ==========================================

let appConfig = {
    startDate: "2026-08-01",
    endDate: "2026-08-07",
    shiftHours: 8,
    resources: [
        { id: "R1", name: "Dr. Agnelia", minHours: 24, maxHours: 40, absentDays: ["2026-08-01", "2026-08-02", "2026-08-03"] },
        { id: "R2", name: "Dr. Jessica", minHours: 16, maxHours: 40, absentDays: ["2026-08-01", "2026-08-02"] },
        { id: "R3", name: "Dr. Robert", minHours: 32, maxHours: 48, absentDays: ["2026-08-01", "2026-08-02", "2026-08-04", "2026-08-05"] },
        { id: "R4", name: "Dr. Smith", minHours: 8, maxHours: 24, absentDays: ["2026-08-01", "2026-08-02"] }
    ],
    departments: [
        { id: "D1", name: "Cardiology", minHours: 40, maxHours: 80 },
        { id: "D2", name: "Pediatrics", minHours: 24, maxHours: 60 },
        { id: "D3", name: "Emergency", minHours: 16, maxHours: 48 }
    ],
    mappings: [
        { resourceId: "R1", deptId: "D1", isFeasible: true, minDays: 2, maxDays: 5 },
        { resourceId: "R1", deptId: "D2", isFeasible: true, minDays: 0, maxDays: 3 },
        { resourceId: "R1", deptId: "D3", isFeasible: false, minDays: 0, maxDays: 0 },
        { resourceId: "R2", deptId: "D1", isFeasible: false, minDays: 0, maxDays: 0 },
        { resourceId: "R2", deptId: "D2", isFeasible: true, minDays: 1, maxDays: 4 },
        { resourceId: "R2", deptId: "D3", isFeasible: true, minDays: 1, maxDays: 3 },
        { resourceId: "R3", deptId: "D1", isFeasible: true, minDays: 2, maxDays: 6 },
        { resourceId: "R3", deptId: "D2", isFeasible: false, minDays: 0, maxDays: 0 },
        { resourceId: "R3", deptId: "D3", isFeasible: true, minDays: 1, maxDays: 4 },
        { resourceId: "R4", deptId: "D1", isFeasible: true, minDays: 1, maxDays: 2 },
        { resourceId: "R4", deptId: "D2", isFeasible: true, minDays: 1, maxDays: 2 },
        { resourceId: "R4", deptId: "D3", isFeasible: true, minDays: 0, maxDays: 2 }
    ]
};

let activeSolutionSet = null;
let activeSolutionIndex = 0;

window.addEventListener('DOMContentLoaded', () => {
    // Bind DOM components
    const doc = document;
    const btnHowToUse = doc.getElementById('btn-how-to-use');
    const btnCloseGuide = doc.getElementById('btn-close-guide');
    const modalGuide = doc.getElementById('modal-guide');
    const btnDownloadTemplate = doc.getElementById('btn-download-template');
    const fileUploadInput = doc.getElementById('excel-file-upload');
    const validationAlert = doc.getElementById('validation-alert');
    const validationMsg = doc.getElementById('validation-msg');

    const formSchedule = doc.getElementById('schedule-params-form');
    const inputStart = doc.getElementById('horizon-start');
    const inputEnd = doc.getElementById('horizon-end');
    const inputShift = doc.getElementById('shift-hours');
    const inputWeekendAbsent = doc.getElementById('weekend-absent');

    const tableResourcesBody = doc.getElementById('table-resources').querySelector('tbody');
    const tableDepartmentsBody = doc.getElementById('table-departments').querySelector('tbody');

    const resultsEmpty = doc.getElementById('results-empty');
    const resultsLoading = doc.getElementById('results-loading');
    const resultsContent = doc.getElementById('results-content');
    const violationsPanel = doc.getElementById('violations-panel');
    const violationsList = doc.getElementById('violations-list');
    const scheduleStatusText = doc.getElementById('schedule-status-text');

    const alternateControls = doc.getElementById('alternate-controls');
    const btnPrevAlt = doc.getElementById('btn-prev-alt');
    const btnNextAlt = doc.getElementById('btn-next-alt');
    const altIndicator = doc.getElementById('alt-indicator');

    const calendarTable = doc.getElementById('schedule-calendar-table');
    const summaryResTable = doc.getElementById('summary-resources-table').querySelector('tbody');
    const summaryDeptTable = doc.getElementById('summary-departments-table').querySelector('tbody');

    // Populate default visuals
    inputStart.value = appConfig.startDate;
    inputEnd.value = appConfig.endDate;
    inputShift.value = appConfig.shiftHours;

    function renderInputTables() {
        tableResourcesBody.innerHTML = '';
        appConfig.resources.forEach(r => {
            const row = doc.createElement('tr');
            row.innerHTML = `
                <td><strong>${r.name}</strong></td>
                <td>${r.minHours}h</td>
                <td>${r.maxHours}h</td>
                <td><span class="shift-badge">${r.absentDays.length} days</span></td>
            `;
            tableResourcesBody.appendChild(row);
        });

        tableDepartmentsBody.innerHTML = '';
        appConfig.departments.forEach(d => {
            const row = doc.createElement('tr');
            row.innerHTML = `
                <td><strong>${d.name}</strong></td>
                <td>${d.minHours}h</td>
                <td>${d.maxHours}h</td>
            `;
            tableDepartmentsBody.appendChild(row);
        });
    }

    function renderSolutionIndex(index) {
        if (!activeSolutionSet || !activeSolutionSet.alternates[index]) return;
        
        const solution = activeSolutionSet.alternates[index];
        const dates = getDatesInRange(appConfig.startDate, appConfig.endDate);
        
        if (activeSolutionSet.alternates.length > 1) {
            alternateControls.classList.remove('hidden');
            altIndicator.textContent = `Schedule ${index + 1} of ${activeSolutionSet.alternates.length}`;
            btnPrevAlt.disabled = index === 0;
            btnNextAlt.disabled = index === activeSolutionSet.alternates.length - 1;
        } else {
            alternateControls.classList.add('hidden');
        }

        if (solution.isValid) {
            scheduleStatusText.textContent = "Fully Optimal Schedule (Zero Violations)";
            scheduleStatusText.style.color = "var(--success)";
            violationsPanel.classList.add('hidden');
        } else {
            scheduleStatusText.textContent = "Fallback Schedule (Soft Violations Made)";
            scheduleStatusText.style.color = "var(--warning)";
            violationsList.innerHTML = "<ul>" + 
                solution.violations.map(v => `<li>${v}</li>`).join('') + 
                "</ul>";
            violationsPanel.classList.remove('hidden');
        }

        let calendarHeader = `<tr><th>Resources</th>`;
        dates.forEach(date => {
            const dObj = new Date(date);
            const isWeekend = dObj.getDay() === 0 || dObj.getDay() === 6;
            const weekendClass = isWeekend ? ' class="col-weekend"' : '';
            const dayName = dObj.toLocaleDateString('en-US', { weekday: 'short' });
            calendarHeader += `<th${weekendClass}>${dayName}<br><span class="subtitle">${date}</span></th>`;
        });
        calendarHeader += `</tr>`;
        calendarTable.innerHTML = calendarHeader;

        let calendarBody = "";
        appConfig.resources.forEach(r => {
            calendarBody += `<tr><td><strong>${r.name}</strong></td>`;
            dates.forEach(date => {
                const isWeekend = new Date(date).getDay() === 0 || new Date(date).getDay() === 6;
                const weekendClass = isWeekend ? ' class="cell-weekend"' : '';
                const assignment = solution.assignments.find(a => a.date === date && a.resourceId === r.id);
                if (r.absentDays.includes(date)) {
                    calendarBody += `<td${weekendClass}><span class="shift-badge off">Absent</span></td>`;
                } else if (assignment && assignment.deptId) {
                    const deptName = appConfig.departments.find(d => d.id === assignment.deptId)?.name || assignment.deptId;
                    calendarBody += `<td${weekendClass}><span class="shift-badge assigned">${deptName} (${assignment.hours}h)</span></td>`;
                } else {
                    calendarBody += `<td${weekendClass}><span class="shift-badge">Off</span></td>`;
                }
            });
            calendarBody += `</tr>`;
        });
        calendarTable.innerHTML += calendarBody;

        summaryResTable.innerHTML = "";
        appConfig.resources.forEach(r => {
            const assignedHours = solution.assignments
                .filter(a => a.resourceId === r.id && a.deptId)
                .reduce((sum, a) => sum + a.hours, 0);
                
            let statusBadge = `<span class="shift-badge assigned">Optimal</span>`;
            if (assignedHours < r.minHours) {
                statusBadge = `<span class="shift-badge off">Under-utilized</span>`;
            } else if (assignedHours > r.maxHours) {
                statusBadge = `<span class="shift-badge danger" style="color: var(--danger); background-color: #fef2f2;">Over-limit</span>`;
            }

            const row = doc.createElement('tr');
            row.innerHTML = `
                <td><strong>${r.name}</strong></td>
                <td>${assignedHours} hrs</td>
                <td>${r.minHours}h - ${r.maxHours}h</td>
                <td>${statusBadge}</td>
            `;
            summaryResTable.appendChild(row);
        });

        summaryDeptTable.innerHTML = "";
        appConfig.departments.forEach(d => {
            const assignedHours = solution.assignments
                .filter(a => a.deptId === d.id)
                .reduce((sum, a) => sum + a.hours, 0);
                
            let statusBadge = `<span class="shift-badge assigned">Full Coverage</span>`;
            if (assignedHours < d.minHours) {
                statusBadge = `<span class="shift-badge off">Under-staffed</span>`;
            } else if (assignedHours > d.maxHours) {
                statusBadge = `<span class="shift-badge danger" style="color: var(--danger); background-color: #fef2f2;">Over-allocated</span>`;
            }

            const row = doc.createElement('tr');
            row.innerHTML = `
                <td><strong>${d.name}</strong></td>
                <td>${assignedHours} hrs</td>
                <td>${d.minHours}h - ${d.maxHours}h</td>
                <td>${statusBadge}</td>
            `;
            summaryDeptTable.appendChild(row);
        });
    }

    function triggerScheduleGeneration() {
        resultsEmpty.classList.add('hidden');
        resultsLoading.classList.remove('hidden');
        resultsContent.classList.add('hidden');
        violationsPanel.classList.add('hidden');
        alternateControls.classList.add('hidden');

        setTimeout(() => {
            try {
                const results = solveTimetable(appConfig);
                activeSolutionSet = results;
                activeSolutionIndex = 0;
                
                resultsLoading.classList.add('hidden');
                resultsContent.classList.remove('hidden');
                renderSolutionIndex(0);
            } catch (err) {
                resultsLoading.classList.add('hidden');
                validationMsg.innerHTML = "Internal solver error: " + err.message;
                validationAlert.classList.remove('hidden');
            }
        }, 600);
    }

    // Bindings
    renderInputTables();

    btnHowToUse.addEventListener('click', () => modalGuide.classList.remove('hidden'));
    btnCloseGuide.addEventListener('click', () => modalGuide.classList.add('hidden'));
    modalGuide.addEventListener('click', (e) => {
        if (e.target === modalGuide) modalGuide.classList.add('hidden');
    });

    btnDownloadTemplate.addEventListener('click', () => downloadExcelTemplate());
    
    fileUploadInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = event.target.result;
                const parsedConfig = parseExcelWorkbook(data);
                
                validationAlert.classList.add('hidden');
                appConfig = parsedConfig;
                
                inputStart.value = appConfig.startDate;
                inputEnd.value = appConfig.endDate;
                inputShift.value = appConfig.shiftHours;
                
                renderInputTables();
                triggerScheduleGeneration();
            } catch (err) {
                validationMsg.innerHTML = String(err);
                validationAlert.classList.remove('hidden');
                resultsEmpty.classList.remove('hidden');
                resultsContent.classList.add('hidden');
                violationsPanel.classList.add('hidden');
            }
        };
        reader.readAsArrayBuffer(file);
        fileUploadInput.value = '';
    });

    formSchedule.addEventListener('submit', (e) => {
        e.preventDefault();
        appConfig.startDate = inputStart.value;
        appConfig.endDate = inputEnd.value;
        appConfig.shiftHours = parseInt(inputShift.value, 10);
        
        if (inputWeekendAbsent.checked) {
            const start = new Date(appConfig.startDate);
            const end = new Date(appConfig.endDate);
            let current = new Date(start);
            appConfig.resources.forEach(r => {
                const basicAbsents = r.absentDays.filter(d => {
                    const dayNum = new Date(d).getDay();
                    return dayNum !== 0 && dayNum !== 6;
                });
                while (current <= end) {
                    const day = current.getDay();
                    if (day === 0 || day === 6) {
                        const dStr = current.toISOString().split('T')[0];
                        if (!basicAbsents.includes(dStr)) basicAbsents.push(dStr);
                    }
                    current.setDate(current.getDate() + 1);
                }
                r.absentDays = basicAbsents;
                current = new Date(start);
            });
        }
        renderInputTables();
        triggerScheduleGeneration();
    });

    btnPrevAlt.addEventListener('click', () => {
        if (activeSolutionSet && activeSolutionIndex > 0) {
            activeSolutionIndex--;
            renderSolutionIndex(activeSolutionIndex);
        }
    });

    btnNextAlt.addEventListener('click', () => {
        if (activeSolutionSet && activeSolutionIndex < activeSolutionSet.alternates.length - 1) {
            activeSolutionIndex++;
            renderSolutionIndex(activeSolutionIndex);
        }
    });

    const tabBtns = doc.querySelectorAll('.tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            doc.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            
            btn.classList.add('active');
            const targetId = `tab-${btn.dataset.tab}`;
            doc.getElementById(targetId).classList.add('active');
        });
    });
});
