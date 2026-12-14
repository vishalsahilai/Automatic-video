from .batch import read
from pathlib import Path
import os
from .mcp import GoogleFlowProvider
from .provider import FlowFailure
from .replay import ReplayImageProvider


def make_provider(config, project):
    options = read(config, {})
    provider = options.get('provider', 'google-flow-mcp')
    if provider == 'replay':
        return ReplayImageProvider(options['fixtures'])
    if provider == 'google-flow-mcp':
        return GoogleFlowProvider(config, project)
    if provider == 'gflow-cli':
        from .gflow_cli import GflowCLIProvider
        return GflowCLIProvider(config, project)
    raise FlowFailure('Unknown image provider: ' + str(provider))


def resolve_config(options, root):
    options=dict(options)
    if options.get('provider') == 'gflow-cli':
        value=Path(os.path.expandvars(options['python'])).expanduser()
        options['python']=str(value if value.is_absolute() else Path(root)/value)
        options['runtime_root']=str(Path(root).resolve())
        return options
    for key in ('node','server'):
        value=Path(os.path.expandvars(options[key])).expanduser()
        options[key]=str(value if value.is_absolute() else Path(root)/value)
    options['browser']=dict(options.get('browser',{}))
    for key in ('chromePath','userDataDir'):
        if options['browser'].get(key):options['browser'][key]=os.path.expandvars(options['browser'][key])
    return options
