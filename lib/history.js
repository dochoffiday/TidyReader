// Linear undo/redo over opaque snapshots. Identical consecutive snapshots are ignored.

export class History {
  constructor(limit = 100) {
    this.limit = limit;
    this.stack = [];
    this.index = -1;
  }

  reset(snapshot) {
    this.stack = [snapshot];
    this.index = 0;
  }

  get current() {
    return this.stack[this.index];
  }

  push(snapshot) {
    if (this.index >= 0 && JSON.stringify(snapshot) === JSON.stringify(this.current)) return false;
    this.stack.length = this.index + 1;
    this.stack.push(snapshot);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    return true;
  }

  get canUndo() {
    return this.index > 0;
  }

  get canRedo() {
    return this.index >= 0 && this.index < this.stack.length - 1;
  }

  undo() {
    return this.canUndo ? this.stack[--this.index] : null;
  }

  redo() {
    return this.canRedo ? this.stack[++this.index] : null;
  }
}
