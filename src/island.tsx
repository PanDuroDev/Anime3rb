import React from "react";
import ReactDOM from "react-dom/client";
import MusicIsland from "./components/MusicIsland";
import "./styles/island.css";
import "./styles/sung-words.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MusicIsland />
  </React.StrictMode>,
);
