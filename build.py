# -*- coding: utf-8 -*-
"""生成自包含单文件 index.html。

源码按模块拆分在 assets/style.css 与 js/*.js，便于阅读、修改和报告展示；
发布版把样式与脚本内联进 index.html，使双击 file:// 打开也能零依赖运行
（预览面板、邮件附件、只传单个文件到 Pages 等场景都不会丢资源）。

改动源码后运行：python build.py
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# 顺序不可颠倒：知识库数据 -> 状态机 -> 评测计算层 -> 知识馆内容 -> 主逻辑
# content.js 自带数据、渲染与事件绑定，不修改 app.js；放在主逻辑之前即可独立初始化。
JS_ORDER = ['js/data.js', 'js/state-machine.js', 'js/eval.js', 'js/content.js', 'js/app.js']


def read(rel):
    return (ROOT / rel).read_text(encoding='utf-8')


def main():
    tpl = read('index.template.html')
    css = read('assets/style.css')
    parts = ['/* ===== %s ===== */\n%s' % (f, read(f)) for f in JS_ORDER]
    js = '\n\n'.join(parts)

    # 防止源码里偶然出现的闭合标签提前终止 script / style 块
    js = js.replace('</script', '<\\/script')
    css = css.replace('</style', '<\\/style')

    out = tpl.replace('/*INLINE_CSS*/', css).replace('/*INLINE_JS*/', js)
    if '/*INLINE_CSS*/' in out or '/*INLINE_JS*/' in out:
        raise SystemExit('模板占位符未被完全替换，请检查 index.template.html')

    (ROOT / 'index.html').write_text(out, encoding='utf-8')
    print('已生成 index.html：%d 字符（内联 %d 个 JS 模块 + 1 个 CSS）'
          % (len(out), len(JS_ORDER)))


if __name__ == '__main__':
    main()
