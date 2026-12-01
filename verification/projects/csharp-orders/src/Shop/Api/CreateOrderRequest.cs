using System.ComponentModel.DataAnnotations;

namespace Shop.Api;

/// <summary>What creates an order, with the rules its values keep.</summary>
public class CreateOrderRequest
{
    public Guid CustomerId { get; set; }

    [StringLength(12, MinimumLength = 3)]
    public string Number { get; set; } = "";
}
