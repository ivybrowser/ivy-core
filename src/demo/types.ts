// SPDX-License-Identifier: Apache-2.0
// What the demo window's two sides agree on.
export interface DemoTab { id: number; title: string; active: boolean }
export interface DemoState { tabs: DemoTab[]; url: string; title: string; canGoBack: boolean; canGoForward: boolean; loading: boolean; dark: boolean }
export interface DemoApi {
  navigate(text: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  newTab(): void;
  closeTab(id: number): void;
  selectTab(id: number): void;
  onState(cb: (s: DemoState) => void): void;
}
