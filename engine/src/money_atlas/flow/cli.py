"""Standalone local entry point; does not import or invoke an AI assistant."""
import argparse
import json
from pathlib import Path

from .batch import FlowBatch
from .factory import make_provider


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['configure', 'status', 'prepare', 'run', 'pause', 'cancel'])
    parser.add_argument('--project', required=True, type=Path)
    parser.add_argument('--config', type=Path, default=Path('flow-provider.json'))
    parser.add_argument('--prompts', type=Path)
    parser.add_argument('--reference', type=Path, action='append', default=[])
    parser.add_argument('--flow-project-url')
    parser.add_argument('--pattern', default='L{number:03d}')
    args = parser.parse_args()
    batch = FlowBatch(args.project, event=lambda state: print(json.dumps(dict(type='flow', **state)), flush=True))
    if args.action == 'configure':
        result = batch.configure(args.prompts.read_text(encoding='utf-8-sig'), args.reference,
                                 args.flow_project_url, args.project / 'input' / 'images', args.pattern)
    elif args.action == 'status':
        result = batch.status()
    elif args.action in {'pause', 'cancel'}:
        result = batch.control(args.action)
    else:
        result = batch.run(make_provider(args.config, args.project), prepare_only=args.action == 'prepare')
    print(json.dumps(dict(type='result', flow=result)), flush=True)


if __name__ == '__main__':
    main()
