import React from "react";
import ReactDOM from "react-dom/client";
import MusicIsland from "./components/music/MusicIsland";
import { startTooltips } from "./lib/tooltips";
import "./styles/player/island.css";
import "./styles/ui/tooltips.css";
import "./styles/player/sung-words.css";

startTooltips();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MusicIsland />
  </React.StrictMode>,
);
