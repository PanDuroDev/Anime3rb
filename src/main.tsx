import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Ambient from "./components/Ambient";
import "./styles.css";

const ambient = window.location.hash === "#ambient";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {ambient ? <Ambient /> : <App />}
  </React.StrictMode>,
);
