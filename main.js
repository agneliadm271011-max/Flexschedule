import { downloadExcelTemplate, parseExcelWorkbook } from './excel.js';
import { solveTimetable, getDatesInRange } from './solver.js';

// Default configuration so the app works out-of-the-box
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

// Application State
let activeSolutionSet = null;
let activeSolutionIndex = 0;

// DOM Elements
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

// Initialize view
window.addEventListener('DOMContentLoaded', () => {
    initFormValues();
    renderInputTables();
    setupEventListeners();
});

function initFormValues() {
    inputStart.value = appConfig.startDate;
    inputEnd.value = appConfig.endDate;
    inputShift.value = appConfig.shiftHours;
}

function renderInputTables() {
    // Resources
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

    // Departments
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

function setupEventListeners() {
    // Guide Modal
    btnHowToUse.addEventListener('click', () => modalGuide.classList.remove('hidden'));
    btnCloseGuide.addEventListener('click', () => modalGuide.classList.add('hidden'));
    modalGuide.addEventListener('click', (e) => {
        if (e.target === modalGuide) modalGuide.classList.add('hidden');
    });

    // Template Actions
    btnDownloadTemplate.addEventListener('click', () => downloadExcelTemplate());
    
    fileUploadInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = event.target.result;
                const parsedConfig = parseExcelWorkbook(data);
                
                // Clear validation errors
                validationAlert.classList.add('hidden');

                // Load config into app
                appConfig = parsedConfig;
                initFormValues();
                renderInputTables();
                
                // Trigger auto-schedule on valid upload
                triggerScheduleGeneration();
            } catch (err) {
                showValidationError(err);
            }
        };
        reader.readAsArrayBuffer(file);
        
        // Reset file input so same file can be uploaded again
        fileUploadInput.value = '';
    });

    // Generate Timetable Submit
    formSchedule.addEventListener('submit', (e) => {
        e.preventDefault();
        
        // Read manual form modifications
        appConfig.startDate = inputStart.value;
        appConfig.endDate = inputEnd.value;
        appConfig.shiftHours = parseInt(inputShift.value, 10);
        
        // Regenerate weekend defaults if checked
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
                        if (!basicAbsents.includes(dStr)) {
                            basicAbsents.push(dStr);
                        }
                    }
                    current.setDate(current.getDate() + 1);
                }
                r.absentDays = basicAbsents;
                current = new Date(start); // reset
            });
        }
        
        renderInputTables();
        triggerScheduleGeneration();
    });

    // Alternate navigation buttons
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

    // Tab buttons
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
}

function showValidationError(message) {
    validationMsg.innerHTML = String(message);
    validationAlert.classList.remove('hidden');
    resultsEmpty.classList.remove('hidden');
    resultsContent.classList.add('hidden');
    violationsPanel.classList.add('hidden');
}

function triggerScheduleGeneration() {
    resultsEmpty.classList.add('hidden');
    resultsLoading.classList.remove('hidden');
    resultsContent.classList.add('hidden');
    violationsPanel.classList.add('hidden');
    alternateControls.classList.add('hidden');

    // Simulate standard solving transition (feels extremely polished)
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
            showValidationError("Internal solver error: " + err.message);
        }
    }, 600);
}

function renderSolutionIndex(index) {
    if (!activeSolutionSet || !activeSolutionSet.alternates[index]) return;
    
    const solution = activeSolutionSet.alternates[index];
    const dates = getDatesInRange(appConfig.startDate, appConfig.endDate);
    
    // Update alternates selector
    if (activeSolutionSet.alternates.length > 1) {
        alternateControls.classList.remove('hidden');
        altIndicator.textContent = `Schedule ${index + 1} of ${activeSolutionSet.alternates.length}`;
        btnPrevAlt.disabled = index === 0;
        btnNextAlt.disabled = index === activeSolutionSet.alternates.length - 1;
    } else {
        alternateControls.classList.add('hidden');
    }

    // Set validation status styling
    if (solution.isValid) {
        scheduleStatusText.textContent = "Fully Optimal Schedule (Zero Violations)";
        scheduleStatusText.style.color = "var(--success)";
        violationsPanel.classList.add('hidden');
    } else {
        scheduleStatusText.textContent = "Fallback Schedule (Soft Violations Made)";
        scheduleStatusText.style.color = "var(--warning)";
        
        // Build violations list
        violationsList.innerHTML = "<ul>" + 
            solution.violations.map(v => `<li>${v}</li>`).join('') + 
            "</ul>";
        violationsPanel.classList.remove('hidden');
    }

    // --- 1. Render Calendar Grid ---
    // Header
    let calendarHeader = `<tr><th>Resources</th>`;
    dates.forEach(date => {
        // Formatted day name + date
        const dObj = new Date(date);
        const dayName = dObj.toLocaleDateString('en-US', { weekday: 'short' });
        calendarHeader += `<th>${dayName}<br><span class="subtitle">${date}</span></th>`;
    });
    calendarHeader += `</tr>`;
    calendarTable.innerHTML = calendarHeader;

    // Body rows (Resources)
    let calendarBody = "";
    appConfig.resources.forEach(r => {
        calendarBody += `<tr><td><strong>${r.name}</strong></td>`;
        
        dates.forEach(date => {
            // Find assignment for this date & resource
            const assignment = solution.assignments.find(a => a.date === date && a.resourceId === r.id);
            
            if (r.absentDays.includes(date)) {
                calendarBody += `<td><span class="shift-badge off">Absent</span></td>`;
            } else if (assignment && assignment.deptId) {
                const deptName = appConfig.departments.find(d => d.id === assignment.deptId)?.name || assignment.deptId;
                calendarBody += `<td><span class="shift-badge assigned">${deptName} (${assignment.hours}h)</span></td>`;
            } else {
                calendarBody += `<td><span class="shift-badge">Off</span></td>`;
            }
        });
        
        calendarBody += `</tr>`;
    });
    calendarTable.innerHTML += calendarBody;

    // --- 2. Render Allocation Summaries ---
    // Resource Summaries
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

    // Department Summaries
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
