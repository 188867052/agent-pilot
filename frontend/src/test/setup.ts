import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom 没有实现 Element.prototype.scrollTo，页面里的滚动调用会直接抛错。
Element.prototype.scrollTo = () => {};

afterEach(() => cleanup());
