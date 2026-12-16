import React from "react";
import ReactDOM from "react-dom/client";
import MusicIsland from "./components/MusicIsland";
import { startTooltips } from "./lib/tooltips";
import "./styles/island.css";
import "./styles/tooltips.css";
import "./styles/sung-words.css";

startTooltips();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MusicIsland />
  </React.StrictMode>,
);
