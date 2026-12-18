declare module "@novnc/novnc" {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, transport: object);
    scaleViewport: boolean;
    sendCredentials(credentials: {username:string; password:string}):void;
    sendCtrlAltDel():void;
    disconnect():void;
  }
}
