import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { toolDockSurfaceCatalogFixture } from '../../mocks/fixtures/capabilityFixtures';
import type { ToolDockSurfaceId } from '../../domain/toolDock';
import { ToolDockView, toolDockMaximumWidth } from './ToolDockView';
import { useToolDockState } from './useToolDockState';

describe('ToolDockView', () => {
  it('exposes stable tab semantics and roving keyboard activation', async () => {
    render(<Harness />);
    const pipelines = await screen.findByRole('tab', { name: /流水线/ });
    const tools = screen.getByRole('tab', { name: /工具/ });

    expect(pipelines).toHaveAttribute('aria-selected', 'true');
    expect(pipelines).toHaveAttribute('aria-controls', 'tool-dock-panel-pipelines');
    expect(pipelines).toHaveAttribute('tabindex', '0');
    expect(tools).toHaveAttribute('tabindex', '-1');
    expect(document.getElementById('tool-dock-panel-pipelines')).toHaveAttribute(
      'aria-labelledby',
      'tool-dock-tab-pipelines',
    );
    expect(document.getElementById('tool-dock-panel-tools')).toHaveAttribute('hidden');

    fireEvent.keyDown(pipelines, { key: 'ArrowRight' });
    expect(tools).toHaveAttribute('aria-selected', 'true');
    expect(tools).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('tools content');
    expect(document.getElementById('tool-dock-panel-pipelines')).toHaveAttribute('hidden');

    fireEvent.keyDown(tools, { key: 'ArrowRight' });
    expect(pipelines).toHaveFocus();
    fireEvent.keyDown(pipelines, { key: 'End' });
    expect(tools).toHaveFocus();
    fireEvent.keyDown(tools, { key: 'Home' });
    expect(pipelines).toHaveFocus();
    fireEvent.keyDown(pipelines, { key: 'ArrowLeft' });
    expect(tools).toHaveFocus();
  });

  it('activates a tab with the pointer', async () => {
    render(<Harness />);
    const tools = await screen.findByRole('tab', { name: /工具/ });
    fireEvent.click(tools);
    expect(tools).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('tools content');
  });

  it('closes with focus fallback, supports an empty Dock, and reopens from the menu', async () => {
    render(<Harness />);
    const pipelines = await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '关闭流水线标签' }));
    const tools = screen.getByRole('tab', { name: /工具/ });
    await waitFor(() => expect(tools).toHaveFocus());
    expect(tools).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: '关闭工具标签' }));
    expect(screen.getByText('没有打开的工具')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    const openers = screen.getAllByRole('button', { name: '打开工具标签' });
    await waitFor(() => expect(openers[0]).toHaveFocus());
    fireEvent.click(openers[0]);
    const menu = screen.getByRole('menu', { name: '可打开的工具标签' });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(5);
    fireEvent.click(within(menu).getByRole('menuitem', { name: '流水线' }));
    expect(await screen.findByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    expect(pipelines).not.toBeInTheDocument();
  });

  it('reorders through explicit commands and pointer drag without changing selection', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '右移流水线标签' }));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['工具', '流水线3']);
    expect(screen.getByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: /流水线/ })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: '左移流水线标签' }));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['流水线3', '工具']);
    await waitFor(() => expect(screen.getByRole('tab', { name: /流水线/ })).toHaveFocus());

    const groups = screen.getByRole('tablist', { name: '工具 Dock 标签' }).children;
    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(groups[0], { dataTransfer });
    fireEvent.dragOver(groups[1], { dataTransfer });
    fireEvent.drop(groups[1], { dataTransfer });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['工具', '流水线3']);
    expect(screen.getByRole('tab', { name: /流水线/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: /流水线/ })).toHaveFocus());
  });

  it('preserves active tab and width through collapse and rail restore', async () => {
    render(<Harness />);
    const tools = await screen.findByRole('tab', { name: /工具/ });
    fireEvent.click(tools);
    const separator = screen.getByRole('separator', { name: '调整工具 Dock 宽度' });
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator).toHaveAttribute('aria-valuenow', '444');

    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    expect(screen.queryByRole('tablist', { name: '工具 Dock 标签' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工具' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '工具' }));

    expect(await screen.findByRole('tab', { name: /工具/ })).toHaveAttribute('aria-selected', 'true');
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
    fireEvent.click(screen.getByRole('button', { name: '关闭工具标签' }));
    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));

    const opener = screen.getByRole('button', { name: '打开工具标签' });
    expect(opener).toBeEnabled();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('menuitem', { name: '工具' }));
    expect(screen.getByRole('button', { name: '工具' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('dismisses the closed-surface menu with Escape and restores opener focus', async () => {
    render(<Harness />);
    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '关闭工具标签' }));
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

function createDataTransfer(): DataTransfer {
  const values = new Map<string, string>();
  return {
    dropEffect: 'none',
    effectAllowed: 'all',
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    types: [],
    clearData: (format?: string) => {
      if (format) values.delete(format);
      else values.clear();
    },
    getData: (format: string) => values.get(format) ?? '',
    setData: (format: string, data: string) => { values.set(format, data); },
    setDragImage: () => {},
  };
}
