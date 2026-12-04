/** HUD 布局与保留原风格的响应式升级面板样式。 */
import { HUD_FONT_URL } from './HudAssets';

export const HUD_CSS = `
@font-face {
  font-family: "MiniMart Original";
  src: url(${HUD_FONT_URL}) format("truetype");
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
}
#mm-hud {
  position: fixed;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  font-family:
    "MiniMart Original", "Arial Rounded MT Bold", "PingFang SC", "Microsoft YaHei", system-ui,
    sans-serif;
  color: #272330;
  user-select: none;
}
#mm-hud * {
  box-sizing: border-box;
}
#mm-hud [hidden] {
  display: none !important;
}
#mm-hud button {
  font: inherit;
  color: inherit;
  border: 0;
  cursor: pointer;
  pointer-events: auto;
  min-height: 44px;
  touch-action: manipulation;
}
#mm-hud button:focus-visible {
  outline: 3px solid #fff16b;
  outline-offset: 3px;
}
#mm-hud button:active {
  transform: translateY(2px);
}
#mm-hud button:disabled {
  opacity: 0.45;
  cursor: default;
}
.mm-cash {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  right: max(14px, env(safe-area-inset-right));
  height: 44px;
  display: flex;
  align-items: center;
  gap: 2px;
  background: #626f783b;
  border: 2px solid #6269794d;
  border-radius: 14px;
  padding: 2px 7px 2px 4px;
  min-width: 70px;
  white-space: nowrap;
}
#mm-hud button.mm-cash {
  border: 2px solid #6269794d;
}
.mm-bill {
  width: 37px;
  height: 35px;
  object-fit: contain;
  flex: none;
}
.mm-cash strong {
  font-size: 24px;
  line-height: 1;
  font-weight: 900;
  letter-spacing: -1px;
  color: white;
  -webkit-text-stroke: 1.4px #252a20;
  paint-order: stroke fill;
  text-shadow: 1px 2px 0 #252a20;
}
.mm-side-tools {
  position: absolute;
  top: 20.9%;
  left: max(10px, env(safe-area-inset-left));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px 3px;
  border: 2px solid #62697955;
  border-radius: 14px;
  background: #626f7833;
}
.mm-side-tools button {
  width: clamp(44px, 5.55vh, 60px);
  height: clamp(48px, 6.1vh, 66px);
  border-radius: 6px;
  display: grid;
  place-items: center;
  padding: 5px;
  box-shadow: none;
}
#mm-hud .mm-scene-launch {
  border: 2px solid #9771b9;
  background: #fbf3e5;
  color: #452c57;
  font-size: 14px;
  font-weight: 800;
  white-space: nowrap;
}
.mm-tool-icon {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}
.mm-gear {
  background: transparent;
}
.mm-worker {
  background: transparent;
}
.mm-camera-task {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  max-width: min(48vw, 280px);
  min-height: 44px;
  padding: 8px 16px;
  border-radius: 12px;
  background: #c5e88b;
  box-shadow: 0 3px 0 #64954a;
  font-weight: 800;
  font-size: 14px;
  line-height: 1.25;
}
#mm-hud .mm-camera-task:active {
  transform: translate(-50%, 2px);
}
.mm-upgrade-locate {
  display: grid;
  place-items: center;
  width: 100%;
  padding: 0;
  background: transparent;
}
/* 独立关卡提交目标沿用原风格，锁定与完成均通过文字和数字明确表示。 */
.mm-delivery-tasks {
  position: absolute;
  top: max(68px, calc(env(safe-area-inset-top) + 58px));
  right: max(12px, env(safe-area-inset-right));
  width: clamp(164px, 22vw, 220px);
  max-height: calc(100% - 104px);
  overflow-y: auto;
  padding: 9px;
  border-radius: 14px;
  background: #fff8e9ed;
  border: 2px solid #d9c8a5;
  color: #303b2b;
  pointer-events: auto;
}
.mm-delivery-tasks > strong {
  display: block;
  font-size: 14px;
  margin: 0 0 7px;
}
.mm-delivery-task-list {
  display: grid;
  gap: 6px;
}
#mm-hud .mm-delivery-task {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 48px;
  width: 100%;
  padding: 6px;
  text-align: left;
  background: #d9efbb;
  border-radius: 8px;
  color: #293724;
}
#mm-hud .mm-delivery-task:disabled {
  opacity: 1;
  background: #e2dfd6;
  color: #59594e;
}
#mm-hud .mm-delivery-task.is-complete {
  background: #c9e9ca;
  color: #284d2b;
}
.mm-delivery-task img {
  width: 27px;
  height: 30px;
  object-fit: contain;
  flex: none;
}
.mm-delivery-task span {
  flex: 1;
  min-width: 0;
}
.mm-delivery-task b,
.mm-delivery-task small {
  display: block;
  font-size: 12px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.mm-delivery-task small {
  margin-top: 2px;
  font-size: 11px;
}
.mm-delivery-task strong {
  font-size: 15px;
  white-space: nowrap;
}
/* 医馆目标沿用现金下方的状态区，不接收指针，保留场景点击和移动操作。 */
.mm-clinic-goal {
  position: absolute;
  top: max(68px, calc(env(safe-area-inset-top) + 58px));
  right: max(12px, env(safe-area-inset-right));
  width: min(220px, calc(100vw - 96px));
  padding: 9px 11px;
  border: 2px solid #b8ceb2;
  border-radius: 12px;
  background: #f3faedee;
  color: #254a39;
  pointer-events: none;
  line-height: 1.35;
}
.mm-clinic-goal-title {
  display: block;
  font-size: 14px;
}
.mm-clinic-goal-counts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 5px;
}
.mm-clinic-goal-counts span {
  font-size: 12px;
}
.mm-clinic-goal-counts b {
  display: block;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}
.mm-clinic-goal small {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.mm-clinic-goal[data-complete="true"] {
  border-color: #75a34c;
  background: #f1f8dcee;
}
.mm-toast {
  position: absolute;
  left: 50%;
  bottom: 8%;
  transform: translate(-50%, 8px);
  max-width: min(80vw, 420px);
  padding: 7px 13px;
  border-radius: 10px;
  background: #fff7e9ed;
  color: #34302d;
  font-size: 12px;
  font-weight: 750;
  text-align: center;
  opacity: 0;
  transition:
    opacity 0.15s,
    transform 0.15s;
}
.mm-scene-picker {
  margin: 0 0 16px;
}
.mm-scene-picker p {
  font-size: 14px;
  color: #675273;
  line-height: 1.5;
}
.mm-scene-picker > div {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
  gap: 8px;
}
.mm-scene-picker button {
  padding: 10px 8px;
  border-radius: 9px;
  background: #e9def2;
}
.mm-scene-picker button[aria-current="true"] {
  background: #d9edcc;
  color: #39582c;
  opacity: 1;
}
.mm-toast.is-visible {
  opacity: 1;
  transform: translate(-50%, 0);
}
.mm-menu {
  position: absolute;
  left: max(80px, env(safe-area-inset-left));
  top: 13%;
  bottom: 8%;
  width: 350px;
  max-width: calc(100vw - 96px);
  padding: 16px;
  background: #fff9ef;
  border: 3px solid #d0b5ef;
  border-radius: 17px;
  box-shadow:
    0 9px 0 #65507533,
    0 14px 38px #30223c33;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
}
.mm-menu header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.mm-kicker {
  font-size: 10px;
  color: #83748e;
  letter-spacing: 1px;
  font-weight: 800;
}
.mm-menu h2 {
  margin: 2px 0;
  font-size: 23px;
}
.mm-menu-status {
  font-size: 11px;
  color: #77717d;
  margin: 5px 0 0;
  line-height: 1.5;
}
.mm-close {
  width: 44px;
  height: 44px;
  flex: none;
  background: #d7b7f1;
  border-radius: 11px;
  font-size: 27px !important;
}
.mm-tabs {
  display: flex;
  padding: 4px;
  gap: 3px;
  border-radius: 10px;
  background: #eadcf3;
  margin: 13px 0 8px;
  flex: none;
}
.mm-tabs button {
  flex: 1;
  background: transparent;
  border-radius: 7px;
  font-size: 12px !important;
}
.mm-tabs .is-active {
  background: #fff9ef;
  box-shadow: 0 2px 2px #0002;
}
.mm-menu-content {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding-right: 3px;
}
.mm-station-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 9px;
  background: transparent;
  text-align: left;
  border-bottom: 1px solid #e5dfdf !important;
  padding: 8px 0;
  min-height: 62px !important;
}
.mm-dot {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  background: var(--item-color);
  font-style: normal;
  color: #57462d;
  font-size: 12px;
  flex: none;
}
.mm-station-row strong,
.mm-option-row strong {
  display: block;
  font-size: 12px;
}
.mm-station-row small,
.mm-option-row small {
  display: block;
  font-size: 10px;
  font-weight: 500;
  color: #817784;
  line-height: 1.7;
}
.mm-station-row > b {
  margin-left: auto;
  font-size: 10px;
  color: #679469;
  white-space: nowrap;
}
.mm-option-row {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
  padding: 12px 0;
  border-bottom: 1px solid #e5dfdf;
}
.mm-option-row > div {
  min-width: 0;
}
.mm-option-row button {
  padding: 6px 9px;
  min-width: 75px;
  border-radius: 10px;
  font-size: 12px !important;
  background: #e4d6ed;
  white-space: nowrap;
}
.mm-primary {
  background: #75d76b !important;
  color: #213829 !important;
  box-shadow: 0 3px 0 #459945;
}
.mm-empty {
  padding: 20px 8px;
  color: #817784;
  font-size: 12px;
  line-height: 1.7;
  text-align: center;
}
.mm-menu-tip {
  font-size: 10px;
  color: #817784;
  line-height: 1.5;
  margin: 9px 0 0;
}
.mm-reset-link {
  display: block;
  margin: 14px auto 0;
  background: transparent;
  color: #b15f5e !important;
  font-size: 12px !important;
}
.mm-menu-footer {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.mm-menu-footer button {
  flex: 1;
  border-radius: 10px;
  background: #e4d6ed;
  font-size: 11px !important;
  padding: 7px;
}
.mm-menu-footer button:first-child {
  background: #b4e7a9;
}
.mm-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: #35233a55;
  pointer-events: auto;
  padding: 20px;
}
.mm-dialog {
  width: min(430px, calc(100vw - 40px));
  min-width: 0;
  max-height: 90vh;
  overflow-y: auto;
  background: #fff9ef;
  border: 3px solid #d0b5ef;
  border-radius: 18px;
  padding: 23px;
  text-align: center;
  box-shadow:
    0 8px 0 #49324d33,
    0 18px 45px #30223c33;
}
.mm-dialog h2 {
  margin: 4px 0 16px;
  font-size: 23px;
  line-height: 1.4;
}
.mm-dialog p {
  font-size: 13px;
  color: #7a6e7d;
  line-height: 1.8;
}
.mm-dialog-actions {
  display: flex;
  gap: 9px;
  justify-content: center;
  flex-wrap: wrap;
  margin-top: 18px;
}
.mm-dialog-actions button {
  min-height: 44px;
  padding: 9px 17px;
  background: #e4d6ed;
  border-radius: 10px;
  font-size: 13px !important;
}
.mm-dialog-actions .mm-danger {
  background: #b83c43;
  color: #ffffff;
}
.mm-overlay[data-kind="clinic-therapy"] .mm-dialog {
  border-color: #c9aa63;
}
.mm-clinic-therapy-options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 20px;
}
.mm-clinic-therapy-options button {
  width: 100%;
  min-height: 64px;
  padding: 14px 18px;
  border: 2px solid #92af72 !important;
  border-radius: 12px;
  background: #e3edcb;
  color: #344c2a !important;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.5;
}
.mm-clinic-therapy-options button:focus-visible {
  outline-color: #486c31 !important;
}
.mm-settings-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.mm-settings-grid button {
  border-radius: 11px;
  min-height: 48px;
  background: #e4d6ed;
  font-size: 13px !important;
  padding: 7px;
}
.mm-help-grid {
  display: grid;
  gap: 10px;
  text-align: left;
}
.mm-help-grid p {
  margin: 0;
  border-left: 3px solid #c1a3e2;
  padding-left: 10px;
  font-size: 12px;
}
.mm-help-grid b,
.mm-help-grid span {
  display: block;
}
.mm-help-grid b {
  color: #675273;
}
.mm-help-controls {
  padding: 10px;
  background: #eee3f5;
  border-radius: 10px;
  font-size: 11px !important;
}
.mm-win-medal {
  font-size: 45px;
  color: #f1ca48;
  -webkit-text-stroke: 2px #9e7f2d;
  margin: 10px auto;
}
@media (max-width: 500px) {
  .mm-cash {
    top: max(9px, env(safe-area-inset-top));
    right: max(9px, env(safe-area-inset-right));
    height: 36px;
    min-width: 61px;
    border-radius: 12px;
    padding-right: 6px;
  }
  .mm-bill {
    width: 29px;
    height: 29px;
  }
  .mm-cash strong {
    font-size: 21px;
  }
  .mm-side-tools {
    left: 8px;
    gap: 11px;
  }
  .mm-side-tools button {
    width: 44px;
    height: 48px;
    border-radius: 8px;
  }
  .mm-menu {
    left: 62px;
    right: 10px;
    top: 9%;
    bottom: 6%;
    max-width: none;
    width: auto;
    padding: 12px;
  }
  .mm-menu h2 {
    font-size: 20px;
  }
  .mm-menu-status {
    font-size: 10px;
  }
  .mm-dialog {
    padding: 19px;
  }
  .mm-dialog h2 {
    font-size: 21px;
  }
  .mm-settings-grid {
    gap: 8px;
  }
}
@media (max-height: 520px) {
  .mm-side-tools {
    top: 22%;
    gap: 9px;
  }
  .mm-menu {
    top: 4%;
    bottom: 4%;
    left: 70px;
    max-width: min(350px, calc(100vw - 90px));
  }
  .mm-dialog {
    padding: 17px;
    max-height: 94vh;
  }
  .mm-dialog h2 {
    font-size: 20px;
    margin-bottom: 10px;
  }
  .mm-settings-grid {
    gap: 6px;
  }
  .mm-settings-grid button {
    min-height: 44px;
  }
  .mm-help-grid {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .mm-help-grid p {
    font-size: 10px;
  }
}
.mm-upgrades {
  position: absolute;
  inset: 0;
  background: #0008;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
}
.mm-upgrade-panel {
  font-family: "MiniMart Original", "Arial Rounded MT Bold", sans-serif;
  display: flex;
  flex-direction: column;
  background: #99fb72;
  border-radius: 30px;
  width: 100%;
  height: 75%;
  max-height: calc(100dvh - 20px);
  padding: 8px;
  overflow: hidden;
  box-shadow: 0 5px 0 #43602f44;
}
.mm-upgrade-panel > header {
  height: 72px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  position: relative;
}
.mm-upgrade-title-icon {
  width: 62px;
  height: 62px;
  object-fit: contain;
}
.mm-upgrade-panel h2 {
  font:
    900 clamp(23px, 3.5vw, 40px)/1 "MiniMart Original",
    "Arial Rounded MT Bold",
    sans-serif;
  color: #fff;
  margin: 0;
  -webkit-text-stroke: 5px #111;
  paint-order: stroke fill;
  letter-spacing: -1.5px;
  text-shadow: 0 4px 0 #111;
}
.mm-upgrade-close {
  position: absolute;
  right: 0;
  top: 0;
  width: 52px;
  height: 56px;
  padding: 0;
  background: transparent;
}
.mm-upgrade-close img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.mm-upgrade-tabs {
  display: flex;
  gap: 8px;
  flex: none;
  padding: 8px 9px 0;
  min-height: 50px;
}
.mm-upgrade-tabs button {
  flex: 1;
  border-radius: 17px 17px 0 0;
  padding: 7px 3px 12px;
  min-width: 0;
  color: white !important;
  font-size: clamp(13px, 1.8vw, 21px) !important;
  font-weight: 900 !important;
  -webkit-text-stroke: 2px #222;
  paint-order: stroke fill;
  text-shadow: 0 2px 0 #222;
}
.mm-upgrade-tabs [data-upgrade-category="workers"] {
  background: #8621b1;
}
.mm-upgrade-tabs [data-upgrade-category="machines"] {
  background: #469de0;
}
.mm-upgrade-tabs [data-upgrade-category="animals"] {
  background: #e78220;
}
.mm-upgrade-tabs [aria-selected="true"] {
  padding-bottom: 17px;
  box-shadow: inset 0 3px 0 #fff5;
}
.mm-upgrade-cards {
  --upgrade-card-min-height: 143px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: 8px;
  border-radius: 23px;
  border: 7px solid #a752e6;
  background: #a752e6;
}
.mm-upgrade-cards[data-category="machines"] {
  background: #479fdf;
  border-color: #79d6ee;
}
.mm-upgrade-cards[data-category="animals"] {
  background: #e99b36;
  border-color: #ffcb68;
}
.mm-upgrade-card {
  display: grid;
  grid-template-columns: 48% 28% 24%;
  min-height: var(--upgrade-card-min-height);
  align-items: center;
  gap: 0;
  background: #5abfdc;
  border: 7px solid #8cd4e8;
  border-radius: 22px;
  margin-bottom: 8px;
  padding: 10px 18px;
  color: #fff;
  font-weight: 900;
  -webkit-text-stroke: 2px #3a4043;
  paint-order: stroke fill;
  text-shadow: 0 2px 0 #384044;
}
.mm-upgrade-cards[data-category="workers"] {
  --upgrade-card-min-height: 180px;
}
.mm-upgrade-card.is-locked {
  background: #a584e9;
  border-color: #bb9bef;
}
.mm-upgrade-card:last-child {
  margin-bottom: 0;
}
.mm-upgrade-card figure {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  margin: 0;
  min-width: 0;
}
.mm-upgrade-owner-icon {
  width: 86px;
  height: 82px;
  object-fit: contain;
}
.mm-upgrade-card.is-locked .mm-upgrade-owner-icon {
  filter: brightness(0);
}
.mm-upgrade-card figcaption {
  font-size: 18px;
  line-height: 1.25;
  text-align: center;
  margin-top: 2px;
}
.mm-upgrade-stats {
  display: flex;
  flex-direction: column;
  gap: 16px;
  justify-content: center;
  min-width: 0;
}
.mm-upgrade-stat {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: clamp(13px, 1.8vw, 21px);
  white-space: nowrap;
}
.mm-upgrade-stat small {
  font-size: 11px;
}
.mm-upgrade-purchase {
  display: flex;
  justify-content: flex-end;
  min-width: 0;
  padding-left: 10px;
}
.mm-upgrade-buy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: min(100%, 120px);
  width: 120px;
  min-height: 46px !important;
  padding: 3px 7px;
  border-radius: 18px;
  background: #a2f86e;
  color: white !important;
  font-weight: 900 !important;
  font-size: 23px !important;
  box-shadow: 0 8px 0 #70ba4c;
}
.mm-upgrade-buy img {
  width: 35px;
  height: 32px;
  object-fit: contain;
}
.mm-upgrade-buy:disabled {
  opacity: 0.68 !important;
  cursor: default;
}
.mm-upgrade-buy.can-afford {
  opacity: 1 !important;
}
/* 玩家保留原卡片色彩，每条升级有独立触控入口和可换行状态说明。 */
.mm-upgrade-card.is-player {
  grid-template-columns: minmax(74px, 26%) minmax(0, 1fr);
  column-gap: 12px;
}
.mm-player-upgrade-tracks {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.mm-player-upgrade-track {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  min-width: 0;
}
.mm-player-upgrade-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.mm-player-upgrade-copy strong {
  font-size: 14px;
  line-height: 1.35;
  -webkit-text-stroke-width: 1px;
}
.mm-player-upgrade-value {
  font-size: 17px;
  line-height: 1.3;
  -webkit-text-stroke-width: 1px;
}
.mm-player-upgrade-copy small {
  font-size: 12px;
  line-height: 1.4;
  color: #173344;
  -webkit-text-stroke: 0;
  text-shadow: none;
}
.mm-player-upgrade-track .mm-upgrade-buy {
  min-width: 0;
  max-width: 104px;
  min-height: 44px !important;
}
.mm-upgrade-empty {
  font-size: 16px;
  text-align: center;
  color: white;
  padding: 20px;
}
@media (max-width: 600px) {
  .mm-upgrade-panel {
    height: 83%;
    border-radius: 20px;
    padding: 5px;
  }
  .mm-upgrade-panel > header {
    height: 59px;
  }
  .mm-upgrade-title-icon {
    width: 42px;
    height: 44px;
  }
  .mm-upgrade-panel h2 {
    font-size: 25px;
    -webkit-text-stroke: 3px;
    letter-spacing: -1px;
  }
  .mm-upgrade-close {
    width: 42px;
    height: 45px;
  }
  .mm-upgrade-tabs {
    gap: 8px;
    padding: 6px 4px 0;
    min-height: 48px;
  }
  .mm-upgrade-tabs button {
    font-size: 14px !important;
    border-radius: 12px 12px 0 0;
    min-height: 44px;
    padding-bottom: 9px;
    -webkit-text-stroke: 1.4px;
  }
  .mm-upgrade-tabs [aria-selected="true"] {
    padding-bottom: 9px;
  }
  .mm-upgrade-cards {
    padding: 5px;
    border-width: 4px;
    border-radius: 16px;
  }
  .mm-upgrade-card {
    grid-template-columns: 34% 38% 28%;
    border-width: 5px;
    border-radius: 15px;
    padding: 8px 6px;
  }
  .mm-upgrade-cards[data-category] {
    --upgrade-card-min-height: 121px;
  }
  .mm-upgrade-owner-icon {
    width: 63px;
    height: 67px;
  }
  .mm-upgrade-card figcaption {
    font-size: 12px;
    -webkit-text-stroke: 1.3px;
  }
  .mm-upgrade-stats {
    gap: 14px;
  }
  .mm-upgrade-stat {
    font-size: 13px;
    -webkit-text-stroke: 1.2px;
    gap: 3px;
  }
  .mm-upgrade-stat small {
    font-size: 9px;
  }
  .mm-upgrade-purchase {
    padding-left: 3px;
  }
  .mm-upgrade-buy {
    width: 82px;
    min-width: 0;
    min-height: 44px !important;
    padding: 2px 4px;
    border-radius: 12px;
    font-size: 17px !important;
    -webkit-text-stroke: 1.3px;
    box-shadow: 0 5px 0 #70ba4c;
  }
  .mm-upgrade-buy img {
    width: 25px;
    height: 27px;
  }
}
@media (max-height: 520px) {
  .mm-upgrade-panel {
    height: 96%;
    max-height: calc(100dvh - 12px);
  }
  .mm-upgrade-panel > header {
    height: 48px;
  }
  .mm-upgrade-title-icon {
    width: 40px;
    height: 42px;
  }
  .mm-upgrade-panel h2 {
    font-size: 26px;
    -webkit-text-stroke: 3px;
  }
  .mm-upgrade-close {
    width: 41px;
    height: 44px;
  }
  .mm-upgrade-tabs {
    min-height: 46px;
    padding-top: 0;
  }
  .mm-upgrade-cards[data-category] {
    --upgrade-card-min-height: 110px;
  }
}
@media (orientation: landscape) and (max-height: 520px) {
  .mm-upgrades {
    padding: max(6px, env(safe-area-inset-top)) max(6px, env(safe-area-inset-right))
      max(6px, env(safe-area-inset-bottom)) max(6px, env(safe-area-inset-left));
  }
  .mm-upgrade-panel {
    height: 100%;
    max-height: 100%;
    border-radius: 18px;
    padding: 5px;
  }
  .mm-upgrade-panel > header {
    height: 44px;
  }
  .mm-upgrade-title-icon {
    width: 34px;
    height: 36px;
  }
  .mm-upgrade-panel h2 {
    font-size: 24px;
    letter-spacing: -0.5px;
    -webkit-text-stroke: 3px;
  }
  .mm-upgrade-close {
    width: 44px;
    height: 44px;
  }
  .mm-upgrade-tabs {
    min-height: 44px;
    padding: 0 4px;
    gap: 8px;
  }
  .mm-upgrade-tabs button,
  .mm-upgrade-tabs [aria-selected="true"] {
    min-height: 44px;
    padding: 2px 8px;
    font-size: 18px !important;
    line-height: 1;
  }
  .mm-upgrade-cards[data-category] {
    --upgrade-card-min-height: 96px;
    padding: 4px;
    border-width: 4px;
    border-radius: 15px;
  }
  .mm-upgrade-card {
    grid-template-columns: 28% 44% 28%;
    margin-bottom: 6px;
    padding: 6px 10px;
    border-width: 4px;
    border-radius: 14px;
  }
  .mm-upgrade-owner-icon {
    width: 58px;
    height: 52px;
  }
  .mm-upgrade-card figcaption {
    font-size: 14px;
    line-height: 1.1;
    -webkit-text-stroke: 1.3px;
  }
  .mm-upgrade-stats {
    gap: 8px;
  }
  .mm-upgrade-stat {
    font-size: 17px;
    -webkit-text-stroke: 1.4px;
  }
  .mm-upgrade-purchase {
    padding-left: 8px;
  }
  .mm-upgrade-buy {
    width: 100px;
    min-width: 0;
    min-height: 44px !important;
    font-size: 20px !important;
    padding: 3px 7px;
    border-radius: 12px;
    box-shadow: 0 5px 0 #70ba4c;
  }
  .mm-upgrade-buy img {
    width: 29px;
    height: 28px;
  }
  #mm-hud.mm-upgrades-open .mm-cash {
    z-index: 1;
    left: max(12px, env(safe-area-inset-left));
    right: auto;
    top: max(8px, env(safe-area-inset-top));
    height: 34px;
    min-width: 60px;
    border-radius: 11px;
  }
  #mm-hud.mm-upgrades-open .mm-bill {
    width: 29px;
    height: 29px;
  }
  #mm-hud.mm-upgrades-open .mm-cash strong {
    font-size: 21px;
  }
}
#mm-hud.mm-video-economy .mm-bill {
  width: 44px;
  height: 42px;
}
@media (max-width: 500px) {
  #mm-hud.mm-video-economy .mm-bill {
    width: 36px;
    height: 36px;
  }
}
@media (prefers-reduced-motion: reduce) {
  #mm-hud * {
    transition: none !important;
  }
}
`;
