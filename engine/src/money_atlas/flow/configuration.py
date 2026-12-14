"""Provider selection applies to new batches; existing batch ownership is frozen."""
from pathlib import Path
from .batch import read
from .factory import resolve_config


def selected_config(engine, preferences, project=None):
    engine=Path(engine)
    if project is not None:
        project=Path(project)
        prior=project/'automation/flow-provider.json'
        if any((project/'flow/mcp-state/jobs').glob('*.json')):
            # A lost manifest or manually changed configuration cannot authorize
            # replacing an old submission with a fresh gflow request.
            legacy=read(prior,{})
            return legacy if legacy and legacy.get('provider')!='gflow-cli' else {'provider':'retired-historical'}
        if (project/'flow/batch.json').exists() and prior.is_file():
            # Never transfer an unresolved scene to a different provider.
            return read(prior)
        if (project/'flow/batch.json').exists():
            # Older manual batches used the engine's legacy provider config.
            return read(engine/'flow-provider.json', {})  # Frozen legacy ownership, never inferred as gflow.
    return resolve_config(dict(provider='gflow-cli',python=preferences['gflow_python'],home=preferences['gflow_home'],
                               profile=preferences['gflow_profile'],version=preferences.get('gflow_version','0.118.0'),
                               generation_enabled=preferences.get('gflow_generation_enabled',False)),engine)
