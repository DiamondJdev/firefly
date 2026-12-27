const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const CRASH_WINDOW = 24 * HOUR;
export const EVENT_WINDOW = HOUR;
export const UNSCHEDULABLE_AFTER = MINUTE;
export const MEMORY_LIMIT_RATIO = 0.9;
export const DISK_RATIO = 0.85;
export const HOT_CELSIUS = 80;

export const SYSTEM_NAMESPACES: readonly string[] = ["kube-system", "monitoring"];

export const UPSTREAM_TIMEOUT = 5_000;
export const LOG_LINES = 50;
export const LOG_CHARACTERS = 64 * 1024;
export const CHART_APPS = 5;
