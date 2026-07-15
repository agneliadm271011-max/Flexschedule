/**
 * Excel Excel Template Exporter and Parser using SheetJS (XLSX)
 */

/**
 * Trigger download of the spreadsheet template
 */
export function downloadExcelTemplate() {
    const wb = XLSX.utils.book_new();

    // 1. Settings Sheet
    const settingsData = [
        ["Setting Parameter", "Value", "Explanation / Format"],
        ["Start Date", "2026-08-01", "Plan horizon start (YYYY-MM-DD)"],
        ["End Date", "2026-08-07", "Plan horizon end (YYYY-MM-DD)"],
        ["Standard Shift Hours", 8, "Hours for a single daily assignment (usually 8)"],
        ["Weekend Default Absent", "Yes", "Mark Sat & Sun as off days (Yes / No)"]
    ];
    const wsSettings = XLSX.utils.aoa_to_sheet(settingsData);
    XLSX.utils.book_append_sheet(wb, wsSettings, "Settings");

    // 2. Resources Sheet
    const resourcesData = [
        ["Resource ID", "Name", "Min Hours Needed", "Max Hours Allowed", "Specific Absent Dates"],
        ["R1", "Dr. Agnelia", 24, 40, "2026-08-03"],
        ["R2", "Dr. Jessica", 16, 40, ""],
        ["R3", "Dr. Robert", 32, 48, "2026-08-04, 2026-08-05"],
        ["R4", "Dr. Smith", 8, 24, ""]
    ];
    const wsResources = XLSX.utils.aoa_to_sheet(resourcesData);
    XLSX.utils.book_append_sheet(wb, wsResources, "Resources");

    // 3. Departments Sheet
    const deptsData = [
        ["Department ID", "Name", "Min Total Hours Required", "Max Hours Capacity"],
        ["D1", "Cardiology", 40, 80],
        ["D2", "Pediatrics", 24, 60],
        ["D3", "Emergency", 16, 48]
    ];
    const wsDepts = XLSX.utils.aoa_to_sheet(deptsData);
    XLSX.utils.book_append_sheet(wb, wsDepts, "Departments");

    // 4. Resource Dept Mapping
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

    // Write file
    XLSX.writeFile(wb, "Timetable_Scheduler_Template.xlsx");
}

/**
 * Reads and validates an uploaded Excel workbook
 * Returns parsed Config object or throws formatted error string.
 */
export function parseExcelWorkbook(arrayBuffer) {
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

    // 1. Parse Settings
    const settingsSheet = workbook.Sheets["Settings"];
    const settingsRows = XLSX.utils.sheet_to_json(settingsSheet, { header: 1 });
    const settings = {};
    
    // Simple helper to find parameter values in rows
    settingsRows.forEach((row, idx) => {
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
        throw "Settings Tab error: 'Start Date' is empty or invalid format. Please use YYYY-MM-DD.";
    }
    if (!endDateRaw || isNaN(Date.parse(endDateRaw))) {
        throw "Settings Tab error: 'End Date' is empty or invalid format. Please use YYYY-MM-DD.";
    }
    const shiftHours = Number(shiftHoursRaw);
    if (isNaN(shiftHours) || shiftHours <= 0 || shiftHours > 24) {
        throw "Settings Tab error: 'Standard Shift Hours' must be a number between 1 and 24.";
    }
    const weekendDefault = String(weekendDefaultRaw).trim().toLowerCase() === "yes";

    // 2. Parse Resources
    const resourcesSheet = workbook.Sheets["Resources"];
    const resRows = XLSX.utils.sheet_to_json(resourcesSheet, { header: 1 });
    if (resRows.length < 2) {
        throw "Resources Tab: Please define at least one resource row.";
    }

    const resources = [];
    // Skip headers
    for (let i = 1; i < resRows.length; i++) {
        const row = resRows[i];
        if (!row || row.length === 0 || !row[0]) continue; // Skip empty rows

        const id = String(row[0]).trim();
        const name = String(row[1] || id).trim();
        const minHrs = Number(row[2]);
        const maxHrs = Number(row[3]);
        const offDaysRaw = String(row[4] || "").trim();

        if (isNaN(minHrs) || minHrs < 0) {
            throw `Resources Tab (Row ${i + 1}, Col 'Min Hours Needed'): Must be a valid non-negative number.`;
        }
        if (isNaN(maxHrs) || maxHrs < minHrs) {
            throw `Resources Tab (Row ${i + 1}, Col 'Max Hours Allowed'): Must be a number greater than or equal to Min Hours.`;
        }

        // Parse absent dates
        let absentDays = [];
        if (offDaysRaw) {
            absentDays = offDaysRaw.split(/[,\n]/).map(d => d.trim()).filter(d => d.length > 0);
            for (const d of absentDays) {
                if (isNaN(Date.parse(d))) {
                    throw `Resources Tab (Row ${i + 1}, Col 'Specific Absent Dates'): '${d}' is not a valid YYYY-MM-DD date.`;
                }
            }
        }

        // Add weekends default if checked
        if (weekendDefault) {
            const start = new Date(startDateRaw);
            const end = new Date(endDateRaw);
            let current = new Date(start);
            while (current <= end) {
                const day = current.getDay();
                if (day === 0 || day === 6) { // Sunday or Saturday
                    const dStr = current.toISOString().split('T')[0];
                    if (!absentDays.includes(dStr)) {
                        absentDays.push(dStr);
                    }
                }
                current.setDate(current.getDate() + 1);
            }
        }

        resources.push({ id, name, minHours: minHrs, maxHours: maxHrs, absentDays });
    }

    // 3. Parse Departments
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
            throw `Departments Tab (Row ${i + 1}, Col 'Max Hours Capacity'): Must be a number greater than or equal to Min Total Hours.`;
        }

        departments.push({ id, name, minHours: minHrs, maxHours: maxHrs });
    }

    // 4. Parse Mappings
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
