// What every page has in common.

class Page {
  constructor(app) {
    this.app = app;
  }
  // Always the portfolio of the currently ticked brokers.
  get portfolio() { return this.app.portfolio; }
  // The explanations of all figures; a page may compare with another index.
  get about() { return explain(this.portfolio, this.index); }

  // Changes display settings and draws the page again.
  redrawWith(changes) {
    Object.assign(this, changes);
    this.app.redraw();
  }

  // Called when other brokers are ticked; forget choices that no longer apply.
  onBrokersChanged() {}
}
