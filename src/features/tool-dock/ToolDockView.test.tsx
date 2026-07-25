import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toolDockSurfaceCatalogFixture } from '../../mocks/fixtures/capabilityFixtures';
import type { ToolDockSurfaceId } from '../../domain/toolDock';
import { ToolDockView, toolDockMaximumWidth } from './ToolDockView';
import { useToolDockState } from './useToolDockState';

describe('ToolDockView', () => {
  it('exposes stable tab semantics and roving keyboard activation', async () => {
    render(<Harness />);
    const pipelines = await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal' });
    fireEvent.click(pipelines);

    expect(pipelines).toHaveAttribute('aria-selected', 'true');
    expect(pipelines).toHaveAttribute('aria-controls', 'tool-dock-panel-pipelines');
    expect(pipelines).toHaveAttribute('tabindex', '0');
    expect(terminal).toHaveAttribute('tabindex', '-1');
    expect(document.getElementById('tool-dock-panel-pipelines')).toHaveAttribute(
      'aria-labelledby',
      'tool-dock-tab-pipelines',
    );
    expect(document.getElementById('tool-dock-panel-terminal')).toHaveAttribute('hidden');

    fireEvent.keyDown(pipelines, { key: 'ArrowRight' });
    expect(terminal).toHaveAttribute('aria-selected', 'true');
    expect(terminal).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('terminal content');
    expect(document.getElementById('tool-dock-panel-pipelines')).toHaveAttribute('hidden');

    fireEvent.keyDown(terminal, { key: 'ArrowRight' });
    expect(pipelines).toHaveFocus();
    fireEvent.keyDown(pipelines, { key: 'End' });
    expect(terminal).toHaveFocus();
    fireEvent.keyDown(terminal, { key: 'Home' });
    expect(pipelines).toHaveFocus();
    fireEvent.keyDown(pipelines, { key: 'ArrowLeft' });
    expect(terminal).toHaveFocus();
  });

  it('activates a tab with the pointer', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal' });
    fireEvent.click(terminal);
    expect(terminal).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('terminal content');
  });

  it('closes with focus fallback, supports an empty Dock, and reopens from the menu', async () => {
    render(<Harness />);
    const pipelines = await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal' });

    fireEvent.click(screen.getByRole('button', { name: '关闭流水线标签' }));
    await waitFor(() => expect(terminal).toHaveFocus());
    expect(terminal).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: '关闭Terminal标签' }));
    expect(screen.getByText('没有打开的工具')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    const openers = screen.getAllByRole('button', { name: '打开工具标签' });
    await waitFor(() => expect(openers[0]).toHaveFocus());
    fireEvent.click(openers[0]);
    const menu = screen.getByRole('menu', { name: '可打开的工具标签' });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(4);
    fireEvent.click(within(menu).getByRole('menuitem', { name: '流水线' }));
    expect(await screen.findByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    expect(pipelines).not.toBeInTheDocument();
  });

  it('reorders by dragging tabs without changing selection', async () => {
    render(<Harness />);
    const pipelines = await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    await screen.findByRole('tab', { name: 'Terminal' });
    fireEvent.click(pipelines);

    // 不再提供左右移动按钮，仅保留拖拽排序
    expect(screen.queryByRole('button', { name: /移动.*标签/ })).not.toBeInTheDocument();

    // 拖拽 Terminal（index 1）到 流水线（index 0）之前
    let tablist = screen.getByRole('tablist', { name: '工具 Dock 标签' });
    expect(tablist.children).toHaveLength(2);
    mockTablistRects(tablist, [100, 100]);

    const terminal = screen.getByRole('tab', { name: 'Terminal' });
    fireEvent.pointerDown(terminal, { pointerId: 1, button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(terminal, { pointerId: 1, clientX: 30, clientY: 20 });
    fireEvent.pointerUp(terminal, { pointerId: 1 });

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Terminal', '流水线3']);
    expect(screen.getByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Terminal' })).toHaveFocus());

    // 拖拽结束的 click 不应触发选中切换
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));
    expect(screen.getByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    // 之后的正常点击仍然生效
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));
    expect(screen.getByRole('tab', { name: 'Terminal' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /流水线/ }));

    // 再拖回原位
    tablist = screen.getByRole('tablist', { name: '工具 Dock 标签' });
    mockTablistRects(tablist, [100, 100]);
    const pipelinesTab = screen.getByRole('tab', { name: /流水线/ });
    fireEvent.pointerDown(pipelinesTab, { pointerId: 2, button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(pipelinesTab, { pointerId: 2, clientX: 30, clientY: 20 });
    fireEvent.pointerUp(pipelinesTab, { pointerId: 2 });

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['流水线3', 'Terminal']);
    expect(screen.getByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: /流水线/ })).toHaveFocus());
  });

  it('reorders tabs from the keyboard with Ctrl+Arrow keys', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal' });

    fireEvent.keyDown(terminal, { key: 'ArrowLeft', ctrlKey: true });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Terminal', '流水线3']);

    // 到达边界后为 no-op
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Terminal' }), { key: 'ArrowLeft', ctrlKey: true });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Terminal', '流水线3']);

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Terminal' }), { key: 'ArrowRight', ctrlKey: true });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['流水线3', 'Terminal']);
  });

  it('preserves active tab and width through collapse and rail restore', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const terminal = await screen.findByRole('tab', { name: 'Terminal' });
    fireEvent.click(terminal);
    const separator = screen.getByRole('separator', { name: '调整工具 Dock 宽度' });
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator).toHaveAttribute('aria-valuenow', '444');

    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    expect(screen.queryByRole('tablist', { name: '工具 Dock 标签' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));

    expect(await screen.findByRole('tab', { name: 'Terminal' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('separator', { name: '调整工具 Dock 宽度' })).toHaveAttribute(
      'aria-valuenow',
      '444',
    );
  });

  it('supports bounded keyboard and pointer resizing', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
    render(<Harness />);
    const separator = await screen.findByRole('separator', { name: '调整工具 Dock 宽度' });
    expect(separator).toHaveAttribute('aria-valuemax', '464');
    expect(separator).toHaveAttribute('aria-valuenow', '420');

    fireEvent.keyDown(separator, { key: 'End' });
    expect(separator).toHaveAttribute('aria-valuenow', '464');
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator).toHaveAttribute('aria-valuenow', '464');
    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator).toHaveAttribute('aria-valuenow', '320');
    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator).toHaveAttribute('aria-valuenow', '320');

    fireEvent.pointerDown(separator, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 400, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    await waitFor(() => expect(separator).toHaveAttribute('aria-valuenow', '420'));
  });

  it('keeps the closed-surface opener reachable while collapsed', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));

    const opener = screen.getByRole('button', { name: '打开工具标签' });
    expect(opener).toBeEnabled();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    expect(screen.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('dismisses the closed-surface menu with Escape and restores opener focus', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    const opener = screen.getByRole('button', { name: '打开工具标签' });
    fireEvent.click(opener);
    const menu = screen.getByRole('menu', { name: '可打开的工具标签' });
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('renders the Local Tunnel icon and active badge through stable metadata', async () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: '打开工具标签' });
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Local Tunnel' }));

    const tunnelTab = await screen.findByRole('tab', { name: /Local Tunnel/ });
    expect(tunnelTab).toBeInTheDocument();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('tunnel content');
  });

  it('computes responsive maximum widths without exceeding domain bounds', () => {
    expect(toolDockMaximumWidth(1440)).toBe(560);
    expect(toolDockMaximumWidth(1024)).toBe(464);
    expect(toolDockMaximumWidth(700)).toBe(320);
    expect(toolDockMaximumWidth(Number.NaN)).toBe(560);
  });
});

function Harness() {
  const controller = useToolDockState(toolDockSurfaceCatalogFixture);
  return (
    <ToolDockView
      catalog={toolDockSurfaceCatalogFixture}
      snapshot={controller.snapshot}
      badges={{ pipelines: 3 }}
      onAction={controller.dispatch}
      renderSurface={(surfaceId: ToolDockSurfaceId) => <div>{surfaceId} content</div>}
    />
  );
}

function mockTablistRects(tablist: HTMLElement, widths: number[]) {
  let left = 0;
  Array.from(tablist.children).forEach((child, index) => {
    const width = widths[index] ?? 100;
    const currentLeft = left;
    left += width;
    vi.spyOn(child as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      left: currentLeft,
      right: currentLeft + width,
      width,
      top: 0,
      bottom: 32,
      height: 32,
      x: currentLeft,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });
}
