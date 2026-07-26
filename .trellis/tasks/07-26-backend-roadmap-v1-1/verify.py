#!/usr/bin/env python3
"""验证 BACKEND_ROADMAP.md 的任务ID和依赖关系"""
import re
import sys

def parse_roadmap(filename):
    """解析路线图，提取任务ID和依赖"""
    tasks = {}
    current_phase = None
    current_task = None

    with open(filename, 'r', encoding='utf-8') as f:
        for line in f:
            # 匹配 Phase
            phase_match = re.match(r'^## Phase (\d+):', line)
            if phase_match:
                current_phase = int(phase_match.group(1))
                continue

            # 匹配 Task
            task_match = re.match(r'^### Task (\d+)\.(\d+):', line)
            if task_match:
                phase = int(task_match.group(1))
                task_num = int(task_match.group(2))
                task_id = f"{phase}.{task_num}"
                current_task = task_id
                tasks[task_id] = {
                    'phase': phase,
                    'num': task_num,
                    'deps': []
                }
                continue

            # 匹配依赖
            if current_task and line.strip().startswith('**依赖**'):
                # 提取所有任务引用
                deps = re.findall(r'Task (\d+\.\d+)', line)
                tasks[current_task]['deps'] = deps

    return tasks

def verify_tasks(tasks):
    """验证任务的完整性和依赖关系"""
    errors = []

    # 检查任务ID的连续性
    phases = {}
    for task_id, info in tasks.items():
        phase = info['phase']
        if phase not in phases:
            phases[phase] = []
        phases[phase].append(info['num'])

    for phase in sorted(phases.keys()):
        task_nums = sorted(phases[phase])
        for i, num in enumerate(task_nums, 1):
            if num != i:
                errors.append(f"Phase {phase}: 任务编号不连续，期望 {i}，实际 {num}")

    # 检查依赖关系
    for task_id, info in tasks.items():
        for dep_id in info['deps']:
            # 检查依赖是否存在
            if dep_id not in tasks:
                errors.append(f"Task {task_id}: 依赖 {dep_id} 不存在")
                continue

            dep_info = tasks[dep_id]

            # 检查是否有前向依赖（依赖未来的任务）
            if dep_info['phase'] > info['phase']:
                errors.append(f"Task {task_id}: 前向依赖到 Phase {dep_info['phase']} 的 Task {dep_id}")
            elif dep_info['phase'] == info['phase'] and dep_info['num'] >= info['num']:
                errors.append(f"Task {task_id}: 依赖同阶段的后续任务 {dep_id}")

    return errors

def main():
    tasks = parse_roadmap('BACKEND_ROADMAP.md')

    print(f"[OK] 找到 {len(tasks)} 个任务")
    print(f"[OK] 覆盖 {len(set(t['phase'] for t in tasks.values()))} 个阶段")

    errors = verify_tasks(tasks)

    if errors:
        print(f"\n[ERROR] 发现 {len(errors)} 个问题:")
        for error in errors:
            print(f"  - {error}")
        return 1
    else:
        print("\n[OK] 所有任务ID和依赖关系验证通过")
        return 0

if __name__ == '__main__':
    sys.exit(main())
