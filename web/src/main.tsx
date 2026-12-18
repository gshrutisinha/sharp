import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import Landing from "./ui/Landing";
import "./styles.css";

const App = lazy(() => import("./app/App"));
const isApp = location.pathname.replace(/\/$/, "") === "/app";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isApp ? (
      <Suspense fallback={null}>
        <App />
      </Suspense>
    ) : (
      <Landing />
    )}
  </StrictMode>,
);
