export const getTabData = async (
    ti: number,
    callback?: (($tb: LocalTabData, update: (
        data: LocalTabData) => Promise<void>) => Promise<LocalTabData | null | undefined | void>) | LocalTabData | null): Promise<LocalTabData> => {
    const $tb = await $a!.dMap.d<LocalTabData>(`tabs-data/${String(ti).padStart(3, "0")}.json`).with(async ($tb, update) => {
      if (callback) {
        if ("function" === typeof callback) {
          $tb = (await callback($tb, update)) ?? $tb;
        } else {
          $tb = callback;
          await update(callback);
        }
      }

      return $tb;
    });

    return $tb;
}