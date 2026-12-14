"""Provider selection applies to new batches; existing batch ownership is frozen."""
from pathlib import Path
from .batch import read
from .factory import resolve_config


def selected_config(engine, preferences, project=None):
    engine=Path(engine)
    if project is not None:
        project=Path(project)
        prior=project/'automation/flow-provider.json'
        if (project/'flow/batch.json').exists() and prior.is_file():
            # Never transfer an unresolved scene to a different provider.
            return read(prior)
        if (project/'flow/batch.json').exists():
            # Older manual batches used the engine's legacy provider config.
            options=read(engine/'flow-provider.json')
            return resolve_config(options,engine) if options.get('provider','google-flow-mcp')=='google-flow-mcp' else options
    if preferences.get('image_provider')=='gflow-cli':
        return resolve_config(dict(provider='gflow-cli',python=preferences['gflow_python'],home=preferences['gflow_home'],
                                   profile=preferences['gflow_profile'],version='0.118.0',generation_enabled=preferences.get('gflow_generation_enabled',False)),engine)
    options=read(engine/'flow-provider.json')
    if options.get('provider','google-flow-mcp')!='google-flow-mcp': return options
    options=resolve_config(options,engine)
    options['browser']=dict(options.get('browser',{}),userDataDir=preferences['flow_profile'],chromePath=preferences['flow_chrome'],cdpPort=int(preferences['flow_port']))
    options['lock_file']=str(engine/'flow-provider.lock')
    return options
