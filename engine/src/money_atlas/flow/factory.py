from .batch import read
from pathlib import Path
import os
from .provider import FlowFailure


def make_provider(config, project):
    options = read(config, {})
    provider = options.get('provider')
    if provider == 'gflow-cli':
        from .gflow_cli import GflowCLIProvider
        return GflowCLIProvider(config, project)
    raise FlowFailure('LEGACY_PROVIDER_RETIRED: This historical batch is preserved and cannot run in the gflow-only application. Review its existing jobs; do not resubmit uncertain scenes.')


def resolve_config(options, root):
    options=dict(options)
    if options.get('provider') == 'gflow-cli':
        value=Path(os.path.expandvars(options['python'])).expanduser()
        options['python']=str(value if value.is_absolute() else Path(root)/value)
        options['runtime_root']=str(Path(root).resolve())
        return options
    raise FlowFailure('LEGACY_PROVIDER_RETIRED: Old provider configuration was preserved; no automatic transfer is allowed.')
