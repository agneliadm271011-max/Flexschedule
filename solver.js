/**
 * Timetable Scheduler Constraint Solver
 */

// Helper to generate list of dates between start and end inclusive
export function getDatesInRange(startDateStr, endDateStr) {
    const dates = [];
    let current = new Date(startDateStr);
    const end = new Date(endDateStr);
    while (current <= end) {
        dates.push(current.toISOString().split('T')[0]);
        current.setDate(current.getDate() + 1);
    }
    return dates;
}

/**
 * Solves the timetable problem.
 * Returns { assignments, violations, isValid, alternates }
 */
export function solveTimetable(config) {
    const dates = getDatesInRange(config.startDate, config.endDate);
    if (dates.length === 0) {
        return { assignments: [], violations: ["Start date must be before or equal to End date."], isValid: false, alternates: [] };
    }

    const { resources, departments, mappings, shiftHours } = config;

    // Helper map structures for fast access
    const resourceMap = new Map(resources.map(r => [r.id, r]));
    const departmentMap = new Map(departments.map(d => [d.id, d]));
    
    // mapping keys: `${resourceId}_${deptId}`
    const mappingBounds = new Map();
    const feasibilityMap = new Map(); // `${resourceId}_${deptId}` -> boolean
    
    // Default mapping rules: assume not feasible unless mapped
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

    // Helper: Compute violation details and score for a given assignment matrix
    // matrix: { [date]: { [resourceId]: deptId | null } }
    function evaluateSchedule(matrix) {
        let score = 0;
        const violations = [];

        // 1. Check hard absence constraint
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

        // 2. Resource Hours Constraints
        const resourceHours = {};
        resources.forEach(r => { resourceHours[r.id] = 0; });
        
        // Days spent by resource in each department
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
                score += diff * 100;
                violations.push(`Resource ${r.name} worked ${hrs} hrs (min target: ${r.minHours} hrs, shortfall of ${diff} hrs).`);
            }
            if (hrs > r.maxHours) {
                const diff = hrs - r.maxHours;
                score += diff * 100;
                violations.push(`Resource ${r.name} worked ${hrs} hrs (max limit: ${r.maxHours} hrs, excess of ${diff} hrs).`);
            }
        });

        // 3. Department Hours Constraints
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
                score += diff * 100;
                violations.push(`Department ${d.name} received ${hrs} hrs (min target: ${d.minHours} hrs, shortfall of ${diff} hrs).`);
            }
            if (hrs > d.maxHours) {
                const diff = hrs - d.maxHours;
                score += diff * 100;
                violations.push(`Department ${d.name} received ${hrs} hrs (max limit: ${d.maxHours} hrs, excess of ${diff} hrs).`);
            }
        });

        // 4. Resource-Dept Day Limit Constraints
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

    // Heuristic solver: runs Simulated Annealing / Local Search
    function findBestMatrix(seedValue) {
        // Initialize random assignment satisfying only hard absence & feasibility constraints where possible
        const matrix = {};
        dates.forEach(date => {
            matrix[date] = {};
            resources.forEach(r => {
                // If absent, always off
                if (r.absentDays.includes(date)) {
                    matrix[date][r.id] = null;
                    return;
                }
                // Filter feasible departments
                const feasibleDepts = departments.filter(d => feasibilityMap.get(`${r.id}_${d.id}`));
                if (feasibleDepts.length === 0) {
                    matrix[date][r.id] = null;
                } else {
                    // Random initialize: 40% chance of Off, 60% chance of random feasible dept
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
        const iterations = 400;

        for (let i = 0; i < iterations; i++) {
            if (bestEval.score === 0) break; // Perfect schedule found!

            // Select a random date & resource to mutate
            const randDate = dates[Math.floor(Math.random() * dates.length)];
            const randRes = resources[Math.floor(Math.random() * resources.length)];

            if (randRes.absentDays.includes(randDate)) continue;

            const oldAssignment = matrix[randDate][randRes.id];
            const feasibleDepts = departments.filter(d => feasibilityMap.get(`${randRes.id}_${d.id}`));
            
            // Choose new random assignment (either null/off or one of feasible depts)
            const choices = [null, ...feasibleDepts.map(d => d.id)].filter(c => c !== oldAssignment);
            if (choices.length === 0) continue;

            const newAssignment = choices[Math.floor(Math.random() * choices.length)];
            matrix[randDate][randRes.id] = newAssignment;

            const nextEval = evaluateSchedule(matrix);

            // Accept criteria
            if (nextEval.score < currentEval.score || Math.random() < Math.exp((currentEval.score - nextEval.score) / temp)) {
                currentEval = nextEval;
                if (currentEval.score < bestEval.score) {
                    bestMatrix = JSON.parse(JSON.stringify(matrix));
                    bestEval = currentEval;
                }
            } else {
                // Revert
                matrix[randDate][randRes.id] = oldAssignment;
            }

            temp *= coolingRate;
        }

        return { matrix: bestMatrix, score: bestEval.score, violations: bestEval.violations };
    }

    // Try finding solutions (run solver multiple times with different seeds)
    const solutions = [];
    const maxRestarts = 15;
    
    for (let attempt = 0; attempt < maxRestarts; attempt++) {
        const sol = findBestMatrix(attempt);
        // Only keep unique assignments lists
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

    // Sort solutions: lowest violation score first
    solutions.sort((a, b) => a.score - b.score);

    const bestSol = solutions[0];
    
    // Formulate final format for index page
    // Convert matrix { [date]: { [resourceId]: deptId } } to flat array of assignments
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

    // Extract alternate schedules that have equivalent score (or reasonably close if zero violations)
    const alternates = solutions
        .filter(s => s.score === bestSol.score)
        .slice(0, 5) // Show top 5 alternate options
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
