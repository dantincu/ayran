import { UtilityCore } from "my-lib-core";

export class Utility extends UtilityCore {
    async resetTabsToRange(n = 12) {
        const { tabs, scripts } = $a!.jspg;
        const code = (await $a!.jspg.readDefaultTemplate()) ?? "";

        // Closing the last tab leaves a fresh blank one behind; it's closed once the new tabs exist.
        await tabs.closeMany(tabs.list().map(tab => tab.id), { force: true });

        for (const name of await scripts.list()) {
            await scripts.remove(name);
        }

        const ids: string[] = [];
        for (let i = 1; i <= n; i++) {
            const id = await tabs.add({ name: String(i).padStart(3, "0") + ".js", code, activate: false });
            await tabs.save(id);
            ids.push(id);
        }

        if (ids.length > 0) {
            tabs.activate(ids[ids.length - 1]);
            const leftovers = tabs.list().map(tab => tab.id).filter(id => !ids.includes(id));
            await tabs.closeMany(leftovers, { force: true });
        }
    }
}