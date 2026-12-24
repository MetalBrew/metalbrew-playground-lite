import { msg } from '../locales/index.js';
import * as base from '@jupyter-widgets/base';
import * as controls from '@jupyter-widgets/controls';
import { ManagerBase } from '@jupyter-widgets/base-manager';
import * as output from '@jupyter-widgets/output';
import { Widget } from '@lumino/widgets';
import '@jupyter-widgets/controls/css/widgets.built.css';
import { notebookOutput, renderBundle, renderTextOutput, widgetViewMime } from './output.js';

class OutputModel extends output.OutputModel {
  defaults() {
    return { ...super.defaults(), msg_id: '', outputs: [] };
  }
  capture(message) {
    if (message.kind === 'clear_output') {
      this.clearOnOutput = message.content.wait;
      if (!this.clearOnOutput) this.set('outputs', []);
      return true;
    }
    const item = notebookOutput(message);
    if (!item) return false;
    const previous = this.clearOnOutput ? [] : this.get('outputs');
    this.clearOnOutput = false;
    const id = message.content.transient?.display_id;
    if (id) item.transient = { display_id: id };
    let next;
    if (message.kind === 'update_display_data')
      next = previous.map((entry) => (id && entry.transient?.display_id === id ? item : entry));
    else {
      const last = previous.at(-1);
      next =
        item.output_type === 'stream' && last?.output_type === 'stream' && last.name === item.name
          ? [...previous.slice(0, -1), { ...item, text: (last.text + item.text).slice(-24000) }]
          : [...previous.slice(-99), item];
    }
    this.set('outputs', next);
    return true;
  }
}

class OutputView extends output.OutputView {
  render() {
    this.el.classList.add('jupyter-widgets', 'widget-output');
    this.listenTo(this.model, 'change:outputs', this.update);
    this.update();
  }
  update() {
    const manager = this.model.widget_manager;
    manager.release(this.el);
    this.el.replaceChildren(
      ...this.model.get('outputs').map((item) => {
        if (!item.data) return renderTextOutput(item);
        const widget = item.data[widgetViewMime];
        return widget ? manager.render(widget, item.data) : renderBundle(item.data);
      }),
    );
  }
  remove() {
    this.model.widget_manager.release(this.el);
    return super.remove();
  }
}

const modules = {
  '@jupyter-widgets/base': base,
  '@jupyter-widgets/controls': controls,
  '@jupyter-widgets/output': { OutputModel, OutputView },
};

function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0)).buffer;
}

function toBase64(value) {
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

class NotebookWidgets extends ManagerBase {
  constructor(send) {
    super();
    this.send = send;
    this.comms = new Map();
    this.pending = new Map();
    this.views = new Map();
    this.sequence = 0;
  }
  async loadClass(name, module) {
    const constructor = modules[module]?.[name];
    if (typeof constructor !== 'function') throw new Error(msg.notebook.unsupportedWidget(module, name));
    return constructor;
  }
  _get_comm_info() {
    return Promise.resolve(
      Object.fromEntries([...this.comms].map(([id, comm]) => [id, { target_name: comm.target_name }])),
    );
  }
  async _create_comm(target, id = `playground-widget-${++this.sequence}`, data, metadata, buffers) {
    const comm = this.makeComm(target, id, null);
    if (data !== undefined) comm.open(data, undefined, metadata, buffers);
    return comm;
  }
  makeComm(target, id, cell) {
    const post = (kind, data = {}, callbacks, metadata = {}, buffers = []) => {
      const request = `widget-request-${++this.sequence}`;
      if (!this.comms.has(id)) return request;
      if (callbacks?.iopub?.status) this.pending.set(request, callbacks.iopub.status);
      this.send('comm', {
        cell,
        request,
        message: {
          kind,
          content: { comm_id: id, target_name: target, data },
          metadata,
          buffers: buffers.map(toBase64),
        },
      });
      return request;
    };
    const comm = {
      comm_id: id,
      target_name: target,
      captures: '',
      open: (...args) => post('comm_open', ...args),
      send: (...args) => post('comm_msg', ...args),
      close: (...args) => post('comm_close', ...args),
      on_msg(callback) {
        this.message = callback;
      },
      on_close(callback) {
        this.closed = callback;
      },
    };
    this.comms.set(id, comm);
    return comm;
  }
  acknowledge(request) {
    const callback = this.pending.get(request);
    this.pending.delete(request);
    callback?.({ content: { execution_state: 'idle' } });
  }
  async receive({ kind, cell, content, metadata, buffers, parent }) {
    const id = content.comm_id;
    const message = {
      content,
      metadata,
      buffers: buffers.map(fromBase64),
      parent_header: { msg_id: parent },
    };
    if (kind === 'comm_open' && content.target_name === this.comm_target_name) {
      const comm = this.makeComm(content.target_name, id, cell);
      await this.handle_comm_open(comm, message);
      comm.captures = content.data.state.msg_id || '';
    } else if (kind === 'comm_msg') {
      const comm = this.comms.get(id);
      const captures = content.data?.state?.msg_id;
      if (comm && typeof captures === 'string') comm.captures = captures;
      await comm?.message?.(message);
    } else if (kind === 'comm_close') {
      const comm = this.comms.get(id);
      this.comms.delete(id);
      comm?.closed?.(message);
    }
  }
  async capture(message) {
    if (!message.parent) return false;
    const comm = [...this.comms.values()].reverse().find((item) => item.captures === message.parent);
    if (!comm) return false;
    const model = await this.get_model(comm.comm_id);
    return model instanceof OutputModel && model.capture(message);
  }
  render({ model_id: id }, fallback) {
    const node = document.createElement('div');
    node.className = 'notebook-widget';
    const entry = {};
    this.views.set(node, entry);
    (async () => {
      const model = await this.get_model(id);
      if (!this.views.has(node)) return;
      const view = await this.create_view(model);
      if (!this.views.has(node)) view.remove();
      else {
        entry.view = view;
        Widget.attach(view.luminoWidget, node);
      }
    })().catch((error) => {
      if (!this.views.has(node)) return;
      node.replaceChildren(renderBundle(fallback));
      node.title = `${msg.notebook.widgetFailed}: ${error.message}`;
    });
    return node;
  }
  release(root) {
    for (const [node, { view }] of this.views) {
      if (!root || root.contains(node)) {
        this.views.delete(node);
        view?.remove();
      }
    }
  }
  dispose() {
    this.release();
    this.comms.clear();
    this.pending.clear();
    this.disconnect();
    this.clear_state().catch(console.error);
  }
}

export const createWidgets = (send) => new NotebookWidgets(send);
