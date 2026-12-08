export class UtilityCore {
    nullifyStr(str: string) {
        return str.length ? str : null;
    }
}

export type UtilityCoreType = typeof UtilityCore;