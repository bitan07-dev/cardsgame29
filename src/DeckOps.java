import java.util.ArrayList;
import java.util.List;
import java.util.Random;

public class DeckOps {
    static Random rand = new Random();
    public static void cutAdd(List<Card> cards) {
        int n = cards.size();
        int a = rand.nextInt(n);
        int b = rand.nextInt(n);
        if (a > b) {
            int temp = a;
            a = b;
            b = temp;
        }
        List<Card> slice = cards.subList(a, b + 1);
        List<Card> middle = new ArrayList<>(slice);
        slice.clear();
        cards.addAll(middle);
    }
}
