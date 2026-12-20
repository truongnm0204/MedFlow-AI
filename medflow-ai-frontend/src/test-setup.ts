import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

configure({ asyncUtilTimeout: 5000 });

// jsdom không implement scrollIntoView — stub no-op để component dùng nó không crash;
// test nào cần assert thì spy ghi đè trên Element.prototype.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
