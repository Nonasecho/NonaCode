#!/usr/bin/env python3
"""验证 BACKEND_ROADMAP.md 的估时汇总"""
import re
import sys

def parse_estimates(filename):
    """解析路线图，提取估时"""
    phase_estimates = {}
    current_phase = None

    with open(filename, 'r', encoding='utf-8') as f:
        content = f.read()

        # 提取每个阶段的估时汇总
        phase_pattern = r'## Phase (\d+):.*?\*\*Phase \1 估时汇总\*\*:\s*(\d+)-(\d+)\s*人日'
        for match in re.finditer(phase_pattern, content, re.DOTALL):
            phase = int(match.group(1))
            min_days = int(match.group(2))
            max_days = int(match.group(3))
            phase_estimates[phase] = (min_days, max_days)

        # 提取总估时
        total_pattern = r'\*\*总估时\*\*:\s*(\d+)-(\d+)\s*人日'
        total_match = re.search(total_pattern, content, re.DOTALL)
        if total_match:
            total_min = int(total_match.group(1))
            total_max = int(total_match.group(2))
        else:
            total_min = total_max = None

    return phase_estimates, (total_min, total_max)

def main():
    phase_estimates, (total_min, total_max) = parse_estimates('BACKEND_ROADMAP.md')

    print(f"[OK] 找到 {len(phase_estimates)} 个阶段的估时")

    # 计算阶段估时的总和
    calc_min = sum(min_days for min_days, _ in phase_estimates.values())
    calc_max = sum(max_days for _, max_days in phase_estimates.values())

    print(f"\n阶段估时汇总:")
    for phase in sorted(phase_estimates.keys()):
        min_days, max_days = phase_estimates[phase]
        print(f"  Phase {phase}: {min_days}-{max_days} 人日")

    print(f"\n计算的总和: {calc_min}-{calc_max} 人日")
    print(f"文档中的总计: {total_min}-{total_max} 人日")

    if calc_min == total_min and calc_max == total_max:
        print("\n[OK] 估时汇总一致")
        return 0
    else:
        print(f"\n[ERROR] 估时汇总不一致!")
        print(f"  期望: {calc_min}-{calc_max}")
        print(f"  实际: {total_min}-{total_max}")
        return 1

if __name__ == '__main__':
    sys.exit(main())
