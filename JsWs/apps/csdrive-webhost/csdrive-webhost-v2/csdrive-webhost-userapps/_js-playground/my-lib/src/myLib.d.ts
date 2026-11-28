export {}

declare global {
    interface MyLibNamespace {
        jspg?: AyranJsPlayground;
        ivk: <T = any>(cmd: string, args: any) => Promise<T>;
    }
    
    interface Window {
      $a?: MyLibNamespace
    }

    // eslint-disable-next-line no-var
    var $a: MyLibNamespace | undefined
}