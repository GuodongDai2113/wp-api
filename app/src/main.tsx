import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";

/** 启动 React 配置页面并启用严格模式检查。 */
function bootstrap(): void {
  const root = document.getElementById("app");
  if (!root) throw new Error("Missing React root element with ID 'app'.");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

bootstrap();
