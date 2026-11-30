/**
 * The number-protection system (pausing a number whose risk score reaches 40, its hourly and daily message limits, the
 * observation window after linking a number) is OFF by default. Set NUMBER_PROTECTION=on on the server to bring it back.
 * While it is off the health events and the score are still recorded for information, but nothing is blocked or paused.
 */
export const numberProtectionOn = (): boolean => typeof process !== "undefined" && process.env?.NUMBER_PROTECTION === "on";
