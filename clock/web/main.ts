import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "./app.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { ios } from "./device.ts";

// On an iPhone, the Home Screen copy opens at this exact page, so the code carries over by itself.
if (ios && location.hash.length > 5) document.querySelector('link[rel="manifest"]')?.remove();
if ("serviceWorker" in navigator && import.meta.env.PROD) void navigator.serviceWorker.register("/sw.js");
mount(App, { target: document.getElementById("app")! });
