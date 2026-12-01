namespace Shop.Controllers;

/// <summary>What a controller throws when the CRUD finds nothing with the key it was given.</summary>
public class NotFoundException(string resource, object key) : Exception($"No {resource} has the key {key}")
{
    /// <summary>The kind of row that was looked for.</summary>
    public string Resource { get; } = resource;

    /// <summary>The key it was looked for by.</summary>
    public object Key { get; } = key;
}
